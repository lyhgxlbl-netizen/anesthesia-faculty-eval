"""Unit tests for the 2026 3-Party Weighted Scoring Engine (Resident 40% + Self 5% + Peer 15% + Mgmt 40%)."""
from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from app.database import get_conn, init_db
from app.scoring_engine import (
    calibrate_zscore_pool,
    check_activity_four_gates,
    compute_supervision_raw_score,
    evaluate_cycle,
)
from app.seed_data import seed_database


class TestScoringEngineV2(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "test_eval_v2.db"
        os.environ["EVAL_DB_PATH"] = str(self.db_path)
        init_db(self.db_path)
        with get_conn(self.db_path) as conn:
            res = seed_database(conn, include_demo_data=True)
            self.cycle_id = res["cycle_id"]

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_seeded_16_faculty_and_excel_weights(self) -> None:
        with get_conn(self.db_path) as conn:
            data = evaluate_cycle(conn, self.cycle_id)

        s = data["summary"]
        lb = data["leaderboard"]
        self.assertEqual(s["faculty_count"], 16)
        names = {r["name"] for r in lb}
        self.assertIn("吴昭君", names)
        self.assertIn("李俊杰", names)

        # Verify weights match Excel Sheet 6 (40% / 5% / 15% / 40%)
        w = s["rule_config"]["weights"]
        self.assertAlmostEqual(w["resident"], 0.40)
        self.assertAlmostEqual(w["self_eval"], 0.05)
        self.assertAlmostEqual(w["peer_eval"], 0.15)
        self.assertAlmostEqual(w["mgmt_eval"], 0.40)

        # Verify ROUNDUP(16 * 0.20) = 4 excellent cap
        self.assertEqual(s["excellent_cap"], 4)
        self.assertLessEqual(s["excellent_count"], 4)
        self.assertGreaterEqual(s["excellent_count"], 3)

        # Verify exact weighted total calculation for 徐时好 (all 4 parts present)
        xu = next(r for r in lb if r["name"] == "徐时好")
        expected_xu = round(
            0.40 * xu["table_a"]["effective_score"]
            + 0.05 * xu["table_b"]["self_score"]
            + 0.15 * xu["table_b"]["peer_score"]
            + 0.40 * xu["table_c"]["score"],
            1,
        )
        self.assertAlmostEqual(xu["weighted_total"], expected_xu, places=1)
        self.assertEqual(xu["grade"], "优秀")
        self.assertEqual(xu["action_suggestion"], "表彰奖励")
        self.assertEqual(xu["gpa"], 1.1)

    def test_missing_component_dynamic_weight_normalization(self) -> None:
        # 王静 starts with Table C pending_cross_review -> mgmt_score is None -> normalized over 0.40+0.05+0.15 = 0.60
        with get_conn(self.db_path) as conn:
            data = evaluate_cycle(conn, self.cycle_id)
        wj = next(r for r in data["leaderboard"] if r["name"] == "王静")
        self.assertIsNone(wj["table_c"]["score"])
        self.assertEqual(wj["table_c"]["review_status"], "pending_cross_review")
        expected = round(
            (
                0.40 * wj["table_a"]["effective_score"]
                + 0.05 * wj["table_b"]["self_score"]
                + 0.15 * wj["table_b"]["peer_score"]
            )
            / 0.60,
            1,
        )
        self.assertAlmostEqual(wj["weighted_total"], expected, places=1)

    def test_resident_n_less_than_3_median_substitution_and_blocks_excellent(self) -> None:
        with get_conn(self.db_path) as conn:
            # Give 李俊杰 12 active months & high scores so only n<3 blocks 优秀
            conn.execute("UPDATE faculty_roster SET active_months = 12 WHERE name = '李俊杰'")
            conn.execute(
                "UPDATE table_c_mgmt_evals SET base_score = 98, bonus_score = 2, mgmt_total = 100 WHERE faculty_id = (SELECT id FROM faculty_roster WHERE name = '李俊杰')"
            )
            conn.execute(
                "UPDATE table_b_peer_self_evals SET total_score = 98 WHERE faculty_id = (SELECT id FROM faculty_roster WHERE name = '李俊杰')"
            )
            data = evaluate_cycle(conn, self.cycle_id)

        ljj = next(r for r in data["leaderboard"] if r["name"] == "李俊杰")
        self.assertEqual(ljj["table_a"]["valid_count"], 2)
        self.assertTrue(ljj["table_a"]["data_insufficient"])
        self.assertEqual(ljj["table_a"]["effective_score"], data["summary"]["dept_resident_median"])
        self.assertNotEqual(ljj["grade"], "优秀")
        self.assertIn("数据不足", " ".join(ljj["warnings"]))

    def test_resident_below_85_blocks_excellent_even_if_total_90_plus(self) -> None:
        with get_conn(self.db_path) as conn:
            # Make 林立 have resident=84 (<85), self=100, peer=100, mgmt=100 -> total = 93.6 >= 90
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '林立'").fetchone()["id"])
            conn.execute(
                "UPDATE table_a_resident_evals SET attitude_score=21, content_score=21, method_score=21, effect_score=21, total_score=84 WHERE faculty_id = ?",
                (fid,),
            )
            conn.execute("UPDATE table_b_peer_self_evals SET total_score=100 WHERE faculty_id = ?", (fid,))
            conn.execute(
                "UPDATE table_c_mgmt_evals SET base_score=100, bonus_score=0, mgmt_total=100, review_status='approved' WHERE faculty_id = ?",
                (fid,),
            )
            data = evaluate_cycle(conn, self.cycle_id)

        ll = next(r for r in data["leaderboard"] if r["name"] == "林立")
        self.assertGreaterEqual(ll["weighted_total"], 90.0)
        self.assertAlmostEqual(ll["table_a"]["effective_score"], 84.0)
        self.assertEqual(ll["grade"], "良好")
        self.assertIn("学员均分<85不得评优", ll["notes"])

    def test_table_c_cap_100_and_veto_forces_unqualified(self) -> None:
        with get_conn(self.db_path) as conn:
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '刘中砥'").fetchone()["id"])
            # Base 96 + Bonus 10 -> capped at 100
            conn.execute(
                "UPDATE table_c_mgmt_evals SET base_score=96, bonus_score=10, mgmt_total=100, veto_flag=0 WHERE faculty_id = ?",
                (fid,),
            )
            data1 = evaluate_cycle(conn, self.cycle_id)
            row1 = next(r for r in data1["leaderboard"] if r["name"] == "刘中砥")
            self.assertAlmostEqual(row1["table_c"]["score"], 100.0)

            # Trigger one-vote veto -> forced 不合格 + 重点整改 + GPA 0.9
            conn.execute("UPDATE table_c_mgmt_evals SET veto_flag=1 WHERE faculty_id = ?", (fid,))
            data2 = evaluate_cycle(conn, self.cycle_id)
            row2 = next(r for r in data2["leaderboard"] if r["name"] == "刘中砥")
            self.assertTrue(row2["veto_flag"])
            self.assertEqual(row2["grade"], "不合格")
            self.assertEqual(row2["action_suggestion"], "重点整改")
            self.assertEqual(row2["gpa"], 0.9)
            self.assertIsNone(row2["rank"])

    def test_sheet2_analytics_and_zscore_low_variance(self) -> None:
        with get_conn(self.db_path) as conn:
            data = evaluate_cycle(conn, self.cycle_id)

        an = data["analytics"]
        self.assertEqual(len(an["grade_distribution"]), 4)
        self.assertEqual(sum(g["count"] for g in an["grade_distribution"]), 16)
        self.assertEqual(len(an["dimension_averages"]), 10)
        labels = [d["label"] for d in an["dimension_averages"]]
        self.assertIn("学员评价·带教态度", labels)
        self.assertIn("教管·教学规范", labels)

        # 林峥 gave 3 identical 96 peer ratings -> low_variance_flag True
        peer_diag = data["zscore_diagnostics"]["peer_raters"]
        lin = next(d for d in peer_diag if d["evaluator_name"] == "林峥")
        self.assertEqual(lin["sample_n"], 3)
        self.assertTrue(lin["low_variance_flag"])
        self.assertFalse(lin["z_active"])

        # Synthetic Z-score calibration sanity check
        recs = [
            {"id": 1, "evaluator_code": "E1", "evaluator_name": "测试", "total_score": 80},
            {"id": 2, "evaluator_code": "E1", "evaluator_name": "测试", "total_score": 90},
            {"id": 3, "evaluator_code": "E1", "evaluator_name": "测试", "total_score": 100},
        ]
        cal, diag = calibrate_zscore_pool(recs, min_n=3, target_mean=85.0, target_sd=6.0)
        self.assertTrue(diag[0]["z_active"])
        self.assertAlmostEqual(cal[2]["calibrated_score"], 85.0, places=2)
        self.assertGreater(cal[3]["calibrated_score"], cal[1]["calibrated_score"])

    def test_four_gates_and_attachment8_lecture_penalty(self) -> None:
        ok, failed = check_activity_four_gates(
            {
                "activity_type": "小讲课",
                "gate_scheduled": 1,
                "gate_qr_checkin": 1,
                "attendee_count": 4,
                "gate_duration": 1,
                "duration_min": 30,
                "gate_artifacts": 1,
            }
        )
        self.assertTrue(ok)
        self.assertEqual(failed, [])

        raw_normal = compute_supervision_raw_score(
            {
                "rubric_type": "attachment8_round",
                "prep_score": 18,
                "impl_score": 45,
                "skill_score": 15,
                "impression_score": 12,
                "turned_into_lecture": 0,
            }
        )
        raw_lect = compute_supervision_raw_score(
            {
                "rubric_type": "attachment8_round",
                "prep_score": 18,
                "impl_score": 45,
                "skill_score": 15,
                "impression_score": 12,
                "turned_into_lecture": 1,
            }
        )
        self.assertEqual(raw_normal, 90.0)
        self.assertEqual(raw_lect, 75.0)


if __name__ == "__main__":
    unittest.main()
