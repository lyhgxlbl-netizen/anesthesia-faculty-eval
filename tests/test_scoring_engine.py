"""Unit tests for the 4-dimensional objective scoring, Z-score calibration, and ranking engine."""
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


class TestScoringEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "test_eval.db"
        os.environ["EVAL_DB_PATH"] = str(self.db_path)
        init_db(self.db_path)
        with get_conn(self.db_path) as conn:
            info = seed_database(conn, include_demo_data=True)
            self.cycle_id = info["cycle_id"]

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def test_16_faculty_seeded_including_new_members(self) -> None:
        with get_conn(self.db_path) as conn:
            res = evaluate_cycle(conn, self.cycle_id)
        names = {r["name"] for r in res["leaderboard"]}
        self.assertEqual(res["summary"]["faculty_count"], 16)
        self.assertIn("吴昭君", names)
        self.assertIn("李俊杰", names)
        # <= 25% excellent cap (16 * 0.25 = 4)
        self.assertEqual(res["summary"]["excellent_cap"], 4)
        self.assertLessEqual(res["summary"]["excellent_count"], 4)

    def test_four_gates_and_cap_at_compliance(self) -> None:
        ok, failed = check_activity_four_gates(
            {"activity_type": "小讲课", "gate_scheduled": 1, "gate_qr_checkin": 1, "attendee_count": 3, "duration_min": 25, "gate_duration": 1, "gate_artifacts": 1}
        )
        self.assertTrue(ok)
        self.assertEqual(failed, [])

        ok2, failed2 = check_activity_four_gates(
            {"activity_type": "教学查房", "gate_scheduled": 1, "gate_qr_checkin": 1, "attendee_count": 2, "duration_min": 30, "gate_duration": 1, "gate_artifacts": 0}
        )
        self.assertFalse(ok2)
        self.assertEqual(len(failed2), 3)

        # Adding 3 more valid activities to a faculty already at >=3 activities must NOT increase Dim 1 score,
        # but MUST increase monthly allowance CNY
        with get_conn(self.db_path) as conn:
            before = evaluate_cycle(conn, self.cycle_id)
            target = next(r for r in before["leaderboard"] if r["name"] == "徐时好")
            d1_before = target["dim1"]["score"]
            allow_before = target["monthly_allowance_cny"]
            conn.execute(
                """
                INSERT INTO dim1_activities (
                    cycle_id, faculty_id, activity_date, month_key, activity_type, topic,
                    gate_scheduled, gate_qr_checkin, attendee_count, duration_min,
                    gate_duration, gate_artifacts, allowance_cny, created_by, created_at
                ) VALUES (?, ?, '2026-11-18', '2026-11', '技能培训', '超额技能示范测试',
                          1, 1, 8, 60, 1, 1, 440, 'TEST', '2026-11-18T00:00:00Z')
                """,
                (self.cycle_id, target["faculty_id"]),
            )
            after = evaluate_cycle(conn, self.cycle_id)
            target_after = next(r for r in after["leaderboard"] if r["name"] == "徐时好")
            self.assertEqual(target_after["dim1"]["score"], d1_before)
            self.assertEqual(target_after["monthly_allowance_cny"], allow_before + 440.0)

    def test_attachment8_lecture_penalty_and_remedial_decoupling(self) -> None:
        raw_normal = compute_supervision_raw_score(
            {"rubric_type": "attachment8_round", "prep_score": 18, "impl_score": 45, "skill_score": 16, "impression_score": 13, "turned_into_lecture": 0}
        )
        raw_lecture = compute_supervision_raw_score(
            {"rubric_type": "attachment8_round", "prep_score": 18, "impl_score": 45, "skill_score": 16, "impression_score": 13, "turned_into_lecture": 1}
        )
        self.assertEqual(raw_normal, 92.0)
        self.assertEqual(raw_lecture, 76.0)

        # Adding a low remedial follow-up supervision must NOT lower Dim 2 score
        with get_conn(self.db_path) as conn:
            before = evaluate_cycle(conn, self.cycle_id)
            chen = next(r for r in before["leaderboard"] if r["name"] == "陈颖")
            d2_before = chen["dim2"]["score"]
            yu = next(r for r in before["leaderboard"] if r["name"] == "李宇")
            conn.execute(
                """
                INSERT INTO dim2_supervisions (
                    cycle_id, faculty_id, evaluator_id, eval_date, quarter, rubric_type,
                    prep_score, impl_score, skill_score, impression_score, turned_into_lecture,
                    raw_score, is_remedial_followup, comments, review_status, created_at
                ) VALUES (?, ?, ?, '2026-11-20', 'Q4', 'attachment8_round',
                          10, 25, 8, 7, 0, 50.0, 1, '改善性跟踪辅导测试(不计分)', 'approved', '2026-11-20T00:00:00Z')
                """,
                (self.cycle_id, chen["faculty_id"], yu["faculty_id"]),
            )
            after = evaluate_cycle(conn, self.cycle_id)
            chen_after = next(r for r in after["leaderboard"] if r["name"] == "陈颖")
            self.assertEqual(chen_after["dim2"]["score"], d2_before)
            self.assertEqual(chen_after["dim2"]["remedial_count"], chen["dim2"]["remedial_count"] + 1)

    def test_zscore_calibration_and_zero_variance_fallback(self) -> None:
        records = [
            # Lenient rater 1: 99, 97, 95
            {"id": 1, "evaluator_id": 1, "evaluator_name": "宽松甲", "raw_score": 99.0},
            {"id": 2, "evaluator_id": 1, "evaluator_name": "宽松甲", "raw_score": 97.0},
            {"id": 3, "evaluator_id": 1, "evaluator_name": "宽松甲", "raw_score": 95.0},
            # Strict rater 2: 86, 82, 78 (same relative rank!)
            {"id": 4, "evaluator_id": 2, "evaluator_name": "严格乙", "raw_score": 86.0},
            {"id": 5, "evaluator_id": 2, "evaluator_name": "严格乙", "raw_score": 82.0},
            {"id": 6, "evaluator_id": 2, "evaluator_name": "严格乙", "raw_score": 78.0},
            # All-same rater 3: 98, 98, 98 (SD == 0)
            {"id": 7, "evaluator_id": 3, "evaluator_name": "全同丙", "raw_score": 98.0},
            {"id": 8, "evaluator_id": 3, "evaluator_name": "全同丙", "raw_score": 98.0},
            {"id": 9, "evaluator_id": 3, "evaluator_name": "全同丙", "raw_score": 98.0},
        ]
        cal, diag = calibrate_zscore_pool(records, min_n=3, target_mean=85.0, target_sd=6.0)
        # Top-ranked faculty under lenient & strict raters calibrate to identical score!
        self.assertAlmostEqual(cal[1]["calibrated_score"], cal[4]["calibrated_score"], places=2)
        self.assertAlmostEqual(cal[2]["calibrated_score"], 85.0, places=2)
        self.assertAlmostEqual(cal[5]["calibrated_score"], 85.0, places=2)
        # Zero-variance rater falls back to raw and triggers low_variance_flag
        self.assertFalse(cal[7]["z_active"])
        self.assertTrue(cal[7]["low_variance_flag"])
        self.assertEqual(cal[7]["calibrated_score"], 98.0)
        d3 = next(d for d in diag if d["evaluator_id"] == 3)
        self.assertTrue(d3["low_variance_flag"])

    def test_clinical_gate_locks_bonus_and_partial_year_protection(self) -> None:
        with get_conn(self.db_path) as conn:
            res = evaluate_cycle(conn, self.cycle_id)
        # 任晓听 has D1 < 75 and D2 < 75 -> approved paper bonus locked at 0!
        ren = next(r for r in res["leaderboard"] if r["name"] == "任晓听")
        self.assertGreater(ren["dim4"]["raw_bonus_capped"], 0)
        self.assertFalse(ren["dim4"]["bonus_unlocked"])
        self.assertEqual(ren["dim4"]["unlocked_points"], 0.0)

        # 李俊杰 has active_months=5 (<6) and no redline -> protected 合格(非完整周期), GPA 1.0, unranked
        li_jj = next(r for r in res["leaderboard"] if r["name"] == "李俊杰")
        self.assertIsNone(li_jj["rank"])
        self.assertEqual(li_jj["grade"], "合格(非完整周期)")
        self.assertEqual(li_jj["gpa"], 1.0)
        self.assertTrue(li_jj["dim1"]["audit_exempt"])

    def test_external_table1_has_strictly_zero_weight_on_total_score(self) -> None:
        with get_conn(self.db_path) as conn:
            before = evaluate_cycle(conn, self.cycle_id)
            target = next(r for r in before["leaderboard"] if r["name"] == "陈颖")
            # Mutate external Table 1 dramatically from 98 -> 55
            conn.execute(
                "UPDATE external_table1_ref SET external_score = 55.0 WHERE cycle_id = ? AND faculty_id = ?",
                (self.cycle_id, target["faculty_id"]),
            )
            after = evaluate_cycle(conn, self.cycle_id)
            target_after = next(r for r in after["leaderboard"] if r["name"] == "陈颖")
            # Score, rank, grade, GPA must remain 100% invariant; only divergence alert turns True
            self.assertEqual(target_after["total_score"], target["total_score"])
            self.assertEqual(target_after["rank"], target["rank"])
            self.assertEqual(target_after["grade"], target["grade"])
            self.assertEqual(target_after["gpa"], target["gpa"])
            self.assertTrue(target_after["external_table1"]["divergence_alert"])

    def test_redline_dual_signoff_veto_overrides_high_score(self) -> None:
        with get_conn(self.db_path) as conn:
            before = evaluate_cycle(conn, self.cycle_id)
            top = before["leaderboard"][0]
            # Insert confirmed dual-signed redline veto
            conn.execute(
                """
                INSERT INTO redline_incidents (
                    cycle_id, faculty_id, incident_date, severity, category,
                    description, evidence_ref, teaching_director_signed, base_director_signed,
                    edu_office_signed, status, created_at
                ) VALUES (?, ?, '2026-11-01', 'red_veto', '刷教分/虚假台账造假',
                          '核实虚假签到记录', 'QC-VETO-01', 1, 1, 0, 'confirmed', '2026-11-01T00:00:00Z')
                """,
                (self.cycle_id, top["faculty_id"]),
            )
            after = evaluate_cycle(conn, self.cycle_id)
            vetoed = next(r for r in after["leaderboard"] if r["faculty_id"] == top["faculty_id"])
            self.assertTrue(vetoed["dim4"]["red_veto"])
            self.assertEqual(vetoed["grade"], "不合格")
            self.assertEqual(vetoed["gpa"], 0.9)
            self.assertIsNone(vetoed["rank"])


if __name__ == "__main__":
    unittest.main()
