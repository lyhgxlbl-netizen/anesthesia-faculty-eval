"""Unit tests for the 2026 weighted scoring engine (resident 50% + management 50%)."""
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
        by_name = {r["name"]: r for r in lb}
        self.assertIn("吴昭君", by_name)
        self.assertIn("李俊杰", by_name)
        # Verify updated titles (吴柳青, 任晓听, 刘中砥 -> 副主任医师; 陈颖 -> 主治医师)
        for n in ("吴柳青", "任晓听", "刘中砥"):
            self.assertEqual(by_name[n]["title"], "副主任医师", f"{n} title must be 副主任医师")
        self.assertEqual(by_name["陈颖"]["title"], "主治医师")
        # Verify all 16 exact real 7-digit emp_codes
        expected_codes = {
            "林峥": "1991427", "刘中砥": "1998665", "李宇": "2000725", "韩晓东": "2003819",
            "李力": "2004820", "吴柳青": "2004867", "王静": "2004868", "宋舒舒": "2004873",
            "朱承武": "2005963", "徐时好": "2006022", "陈颖": "2006063", "黄晓敏": "2007112",
            "林立": "2010384", "任晓听": "2011437", "吴昭君": "2012541", "李俊杰": "2019222",
        }
        for n, code in expected_codes.items():
            self.assertEqual(by_name[n]["emp_code"], code)
        # Verify strictly 7 full-permission admins vs 9 regular teachers
        admins = {r["name"] for r in lb if r["system_role"] in {"director", "secretary"}}
        self.assertEqual(admins, {"李宇", "韩晓东", "徐时好", "王静", "林立", "陈颖", "李力"})
        teachers = {r["name"] for r in lb if r["system_role"] == "teacher"}
        self.assertEqual(len(teachers), 9)
        self.assertIn("黄晓敏", teachers)

        w = s["rule_config"]["weights"]
        self.assertAlmostEqual(w["resident"], 0.50)
        self.assertAlmostEqual(w["self_eval"], 0.0)
        self.assertAlmostEqual(w["peer_eval"], 0.0)
        self.assertAlmostEqual(w["mgmt_eval"], 0.50)

        # 李宇不再作为被评人，演练数据不含他的表A/表B/表C。正式排名少他一人。
        self.assertIsNone(by_name["李宇"]["table_c"]["score"])
        self.assertEqual(by_name["李宇"]["table_c"]["review_status"], "missing")
        self.assertFalse(by_name["李宇"]["eligible_for_ranking"])
        self.assertEqual(s["ranked_count"], 13)
        self.assertEqual(s["excellent_cap"], 3)
        self.assertLessEqual(s["excellent_count"], 3)
        self.assertGreaterEqual(s["excellent_count"], 3)

        # 徐时好 has Table A, stored Table B, and approved Table C.
        # The annual total is only 50% resident + 50% management.
        xu = next(r for r in lb if r["name"] == "徐时好")
        self.assertIn("教学主任", xu["notes"])
        self.assertNotIn("教管成员", xu["notes"])
        wang = next(r for r in lb if r["name"] == "王静")
        self.assertIn("教管成员", wang["notes"])
        self.assertIsNotNone(xu["table_b"]["self_score"])
        self.assertGreater(xu["table_b"]["peer_count"], 0)
        expected_xu = round(
            0.50 * xu["table_a"]["effective_score"] + 0.50 * xu["table_c"]["score"],
            1,
        )
        self.assertAlmostEqual(xu["weighted_total"], expected_xu, places=1)
        self.assertFalse(any("同行互评不足" in w or "自评与同行" in w for r in lb for w in r["warnings"]))
        self.assertEqual(xu["grade"], "优秀")
        self.assertEqual(xu["action_suggestion"], "表彰奖励")
        self.assertEqual(xu["gpa"], 1.1)

    def test_missing_table_c_stays_unranked_and_ignores_table_b(self) -> None:
        # 王静 has Table A and stored Table B, but Table C is not approved.
        # She stays out of the official ranking. Changing Table B must not move the total.
        with get_conn(self.db_path) as conn:
            data = evaluate_cycle(conn, self.cycle_id)
            wj = next(r for r in data["leaderboard"] if r["name"] == "王静")
            self.assertIsNone(wj["table_c"]["score"])
            self.assertEqual(wj["table_c"]["review_status"], "pending_cross_review")
            self.assertIsNotNone(wj["table_b"]["self_score"])
            self.assertFalse(wj["eligible_for_ranking"])
            self.assertIsNone(wj["rank"])
            self.assertEqual(wj["grade"], "待评")
            self.assertTrue(any("暂不纳入正式排名" in w for w in wj["warnings"]))
            resident = wj["table_a"]["effective_score"]
            self.assertAlmostEqual(wj["weighted_total"], resident, places=1)

            conn.execute(
                "UPDATE table_b_peer_self_evals SET total_score = 1 WHERE faculty_id = ?",
                (wj["faculty_id"],),
            )
            data2 = evaluate_cycle(conn, self.cycle_id)
        wj2 = next(r for r in data2["leaderboard"] if r["name"] == "王静")
        self.assertAlmostEqual(wj2["table_b"]["self_score"], 1.0, places=1)
        self.assertAlmostEqual(wj2["weighted_total"], resident, places=1)
        self.assertFalse(wj2["eligible_for_ranking"])
        self.assertEqual(wj2["grade"], "待评")

    def test_stored_table_b_does_not_change_complete_total_or_exports(self) -> None:
        from app.exporters import export_leaderboard_csv, export_personal_pdca_html, export_vault_markdown

        with get_conn(self.db_path) as conn:
            before = evaluate_cycle(conn, self.cycle_id)
            xu = next(r for r in before["leaderboard"] if r["name"] == "徐时好")
            original = xu["weighted_total"]
            conn.execute(
                "UPDATE table_b_peer_self_evals SET total_score = 100 WHERE faculty_id = ?",
                (xu["faculty_id"],),
            )
            after = evaluate_cycle(conn, self.cycle_id)
        xu2 = next(r for r in after["leaderboard"] if r["name"] == "徐时好")
        self.assertAlmostEqual(xu2["table_b"]["self_score"], 100.0, places=1)
        self.assertAlmostEqual(xu2["weighted_total"], original, places=1)
        self.assertEqual(len(after["leaderboard"]), len(before["leaderboard"]))

        csv_text = export_leaderboard_csv(after)
        self.assertIn("学员评价均分(50%)", csv_text)
        self.assertIn("教管评价得分(50%)", csv_text)
        self.assertNotIn("自评", csv_text)
        self.assertNotIn("同行", csv_text)
        md = export_vault_markdown(after)
        self.assertIn("学员评价 50% + 教管评价 50%", md)
        self.assertNotIn("自评", md)
        self.assertNotIn("同行互评", md)
        report = export_personal_pdca_html(after, xu2, [], [])
        self.assertIn("学员评价(50%)", report)
        self.assertIn("教管评价(50%)", report)
        self.assertNotIn("教师自评", report)
        self.assertNotIn("同行互评", report)

    def test_resident_n_less_than_3_median_substitution_and_blocks_excellent(self) -> None:
        with get_conn(self.db_path) as conn:
            # Give 李俊杰 12 active months & high scores so only n<3 blocks 优秀
            conn.execute("UPDATE faculty_roster SET active_months = 12 WHERE name = '李俊杰'")
            conn.execute(
                """
                UPDATE table_c_mgmt_evals
                SET ethics_deduct = 0, ethics_note = '满分依据', sched_status = '正常排课',
                    n_skill = 5, research_score = 10, exam_deduct = 0, norm_deduct = 0,
                    super_raw = '15'
                WHERE faculty_id = (SELECT id FROM faculty_roster WHERE name = '李俊杰')
                """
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
                """
                UPDATE table_c_mgmt_evals
                SET ethics_deduct=0, ethics_note='全满分依据', sched_status='正常排课',
                    n_skill=5, research_score=10, exam_deduct=0, norm_deduct=0,
                    meeting_attend='是', meeting_deduct=0, super_raw='15', review_status='approved'
                WHERE faculty_id = ?
                """,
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
            # 李力 is teaching_group=1 -> max 10+30+30+5+15+10=100, and activity 5*7=35 capped at 30
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '李力'").fetchone()["id"])
            conn.execute(
                """
                UPDATE table_c_mgmt_evals
                SET ethics_deduct=0, ethics_note='全满分督导依据', sched_status='正常排课',
                    n_skill=5, research_score=10, exam_deduct=0, norm_deduct=0,
                    meeting_attend='是', meeting_deduct=0, super_raw='100', veto_flag=0
                WHERE faculty_id = ?
                """,
                (fid,),
            )
            data1 = evaluate_cycle(conn, self.cycle_id)
            row1 = next(r for r in data1["leaderboard"] if r["name"] == "李力")
            self.assertAlmostEqual(row1["table_c"]["score"], 100.0)
            self.assertAlmostEqual(row1["table_c"]["dims"]["teaching_activity"], 30.0)

            # Trigger one-vote veto -> forced 不合格 + 重点整改 + GPA 0.9
            conn.execute("UPDATE table_c_mgmt_evals SET veto_flag=1 WHERE faculty_id = ?", (fid,))
            data2 = evaluate_cycle(conn, self.cycle_id)
            row2 = next(r for r in data2["leaderboard"] if r["name"] == "李力")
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
        # 14 faculty have official grades. 王静 is 待评; 李宇不参与被评分, also 待评, but still listed on the leaderboard.
        self.assertEqual(sum(g["count"] for g in an["grade_distribution"]), 14)
        self.assertEqual(len(an["dimension_averages"]), 10)
        labels = [d["label"] for d in an["dimension_averages"]]
        self.assertIn("学员评价·带教态度", labels)
        self.assertIn("教管·教学规范与出科考", labels)

        # 林峥的三条相同高分里，被评人是李宇的那条已从演练数据移除，剩下两条仍提示低区分度。
        peer_diag = data["zscore_diagnostics"]["peer_raters"]
        lin = next(d for d in peer_diag if d["evaluator_name"] == "林峥")
        self.assertEqual(lin["sample_n"], 2)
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

    def test_checker_fix1_only_self_eval_cannot_rank_or_win_excellent(self) -> None:
        with get_conn(self.db_path) as conn:
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '黄晓敏'").fetchone()["id"])
            conn.execute("DELETE FROM table_a_resident_evals WHERE faculty_id = ?", (fid,))
            conn.execute("DELETE FROM table_c_mgmt_evals WHERE faculty_id = ?", (fid,))
            conn.execute("DELETE FROM table_b_peer_self_evals WHERE faculty_id = ? AND eval_type = 'peer'", (fid,))
            conn.execute("UPDATE table_b_peer_self_evals SET total_score = 100 WHERE faculty_id = ? AND eval_type = 'self'", (fid,))
            data = evaluate_cycle(conn, self.cycle_id)
        row = next(r for r in data["leaderboard"] if r["name"] == "黄晓敏")
        self.assertFalse(row["eligible_for_ranking"])
        self.assertIsNone(row["rank"])
        self.assertEqual(row["grade"], "待评")

    def test_checker_fix2_excellent_cascade_fills_cap_when_rank1_disqualified(self) -> None:
        with get_conn(self.db_path) as conn:
            # Make Rank #1 (林立) have total >= 90 but effA = 84 (<85), so Rank #1 is disqualified from 优秀
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '林立'").fetchone()["id"])
            conn.execute(
                "UPDATE table_a_resident_evals SET attitude_score=21, content_score=21, method_score=21, effect_score=21, total_score=84 WHERE faculty_id = ?",
                (fid,),
            )
            conn.execute("UPDATE table_b_peer_self_evals SET total_score=100 WHERE faculty_id = ?", (fid,))
            conn.execute(
                """
                UPDATE table_c_mgmt_evals
                SET ethics_deduct=0, ethics_note='依据充足', sched_status='正常排课',
                    n_skill=5, research_score=10, exam_deduct=0, norm_deduct=0,
                    meeting_attend='是', meeting_deduct=0, super_raw='15', review_status='approved'
                WHERE faculty_id = ?
                """,
                (fid,),
            )
            data = evaluate_cycle(conn, self.cycle_id)
        # Excellent cap is 3; even though 林立 is #1 and disqualified, cascade fills all 3 slots!
        self.assertEqual(data["summary"]["excellent_cap"], 3)
        self.assertEqual(data["summary"]["excellent_count"], 3)
        ll = next(r for r in data["leaderboard"] if r["name"] == "林立")
        self.assertEqual(ll["grade"], "良好")

    def test_checker_fix3_bottom3_high_score_gpa_review_protection(self) -> None:
        with get_conn(self.db_path) as conn:
            # Raise everyone's scores >= 86 so bottom-3 ranked still have weighted_total >= 85
            conn.execute("UPDATE table_a_resident_evals SET attitude_score=22, content_score=22, method_score=22, effect_score=22, total_score=88")
            conn.execute("UPDATE table_b_peer_self_evals SET total_score=88")
            conn.execute(
                """
                UPDATE table_c_mgmt_evals
                SET ethics_deduct=0, ethics_note='高分依据', sched_status='正常排课',
                    n_skill=4, n_round=1, research_score=7, exam_deduct=0, norm_deduct=0,
                    super_raw='13', veto_flag=0
                """
            )
            data = evaluate_cycle(conn, self.cycle_id)
        ranked = [r for r in data["leaderboard"] if r["rank"] is not None]
        bottom3 = ranked[-3:]
        for r in bottom3:
            self.assertGreaterEqual(r["weighted_total"], 85.0)
            self.assertTrue(r["gpa_review_protected"])
            self.assertEqual(r["gpa"], 1.0)
            self.assertEqual(r["gpa_display"], "1.0(复议暂缓)")

    def test_checker_fix4_unapproved_table_c_veto_does_not_trigger_veto(self) -> None:
        with get_conn(self.db_path) as conn:
            fid = int(conn.execute("SELECT id FROM faculty_roster WHERE name = '王静'").fetchone()["id"])
            conn.execute("UPDATE table_c_mgmt_evals SET veto_flag=1, review_status='pending_cross_review' WHERE faculty_id = ?", (fid,))
            data = evaluate_cycle(conn, self.cycle_id)
        wj = next(r for r in data["leaderboard"] if r["name"] == "王静")
        self.assertFalse(wj["veto_flag"])
        self.assertEqual(wj["grade"], "待评")

    def test_new_table_c_6_modules_fallbacks_evidence_and_recusal(self) -> None:
        from app.scoring_engine import compute_table_c_modules
        # 1. 客观未排课 -> 18, 未评分 -> 9, percentage super_raw='93' -> 14, non-teaching meeting -> 0
        res1 = compute_table_c_modules(
            {
                "ethics_deduct": 1.0, "ethics_note": "",
                "sched_status": "客观未排课", "n_skill": 2, "n_round": 2,
                "exam_deduct": 2.0, "norm_deduct": 3.0,
                "meeting_attend": "是", "meeting_deduct": 0.0,
                "super_raw": "未评分", "research_score": 5.0,
                "veto_flag": 0, "evidence_note": "",
            },
            is_teaching_group=False,
            is_base_director=False,
        )
        self.assertEqual(res1["ethics_awareness"], 9.0)
        self.assertEqual(res1["teaching_activity"], 18.0)
        self.assertEqual(res1["teaching_norm"], 25.0)
        self.assertEqual(res1["meeting_coop"], 0.0)
        self.assertIsInstance(res1["supervision_cap"], int)
        self.assertEqual(res1["supervision_cap"], 9)
        self.assertEqual(res1["research_dev"], 5.0)
        self.assertEqual(res1["mgmt_total"], 66.0)
        self.assertTrue(res1["missing_evidence"])
        self.assertEqual(res1["verdict"], "需改进")
        self.assertEqual(res1["recusal_req"], "由基地主任李宇(2000725)复核签字后生效")

        # Missing notes no longer replace the score grade. Veto still overrides it.
        high = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 5,
                "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "否",
                "super_raw": "15", "research_score": 10, "veto_flag": 0,
            },
            is_teaching_group=False,
            is_base_director=False,
        )
        self.assertEqual(high["mgmt_total"], 95.0)
        self.assertTrue(high["missing_evidence"])
        self.assertEqual(high["verdict"], "优秀")

        good = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 5,
                "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "否",
                "super_raw": "未评分", "research_score": 6, "veto_flag": 0,
            },
            is_teaching_group=False,
            is_base_director=False,
        )
        self.assertEqual(good["mgmt_total"], 85.0)
        self.assertTrue(good["missing_evidence"])
        self.assertEqual(good["verdict"], "良好")

        passed = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 4,
                "exam_deduct": 0, "norm_deduct": 2, "meeting_attend": "否",
                "super_raw": "未评分", "research_score": 0, "veto_flag": 0,
            },
            is_teaching_group=False,
            is_base_director=False,
        )
        self.assertEqual(passed["mgmt_total"], 75.0)
        self.assertFalse(passed["missing_evidence"])
        self.assertEqual(passed["verdict"], "合格")

        vetoed = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 5,
                "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "否",
                "super_raw": "15", "research_score": 10, "veto_flag": 1,
            },
            is_teaching_group=False,
            is_base_director=False,
        )
        self.assertTrue(vetoed["missing_evidence"])
        self.assertEqual(vetoed["verdict"], "一票否决(不合格)")

        res_tg = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 5,
                "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "是",
                "super_raw": "14", "research_score": 10, "ethics_note": "依据完整",
            },
            is_teaching_group=True,
            is_base_director=False,
        )
        self.assertEqual(res_tg["recusal_req"], "由基地主任李宇(2000725)复核签字后生效")

        # 2. Percentage super_raw conversion + base director recusal
        res2 = compute_table_c_modules(
            {
                "ethics_deduct": 0, "sched_status": "正常排课", "n_skill": 5,
                "exam_deduct": 0, "norm_deduct": 0, "meeting_attend": "是",
                "super_raw": "93", "research_score": 10, "ethics_note": "无违规",
            },
            is_teaching_group=True,
            is_base_director=True,
        )
        self.assertIsInstance(res2["supervision_cap"], int)
        self.assertEqual(res2["supervision_cap"], 14)
        self.assertEqual(res2["mgmt_total"], 99.0)
        self.assertEqual(res2["recusal_req"], "基地主任不参与被评分")

        def _c5(raw: str) -> int:
            return compute_table_c_modules(
                {"super_raw": raw, "ethics_note": "依据"},
                is_teaching_group=False,
                is_base_director=False,
            )["supervision_cap"]

        self.assertEqual(_c5("100"), 15)
        self.assertEqual(_c5("0"), 0)
        self.assertEqual(_c5(""), 9)
        self.assertEqual(_c5("未抽检"), 9)
        self.assertEqual(_c5("13.5"), 14)
        self.assertEqual(_c5("13.4"), 13)
        self.assertEqual(_c5("15"), 15)
        for raw in ("100", "0", "93", "13.5", "未评分"):
            self.assertIsInstance(_c5(raw), int)

    def test_table_c_module_owners_swapped(self) -> None:
        from fastapi import HTTPException

        from app.recusal import TABLE_C_MODULE_OWNERS, Actor, assert_can_edit_table_c_module

        # Roster ids stay put. Only module ownership swaps: 李力(2004820) owns meeting, 林立(2010384) owns supervision.
        self.assertEqual(TABLE_C_MODULE_OWNERS["meeting"], "2004820")
        self.assertEqual(TABLE_C_MODULE_OWNERS["supervision"], "2010384")
        lin = Actor(5, "2010384", "林立", "教学秘书A(全权限)", "secretary", True)
        li = Actor(7, "2004820", "李力", "技能导师(全权限)", "director", True)
        other = 8
        assert_can_edit_table_c_module(lin, other, "supervision")
        assert_can_edit_table_c_module(li, other, "meeting")
        with self.assertRaises(HTTPException) as lin_meeting:
            assert_can_edit_table_c_module(lin, other, "meeting")
        self.assertEqual(lin_meeting.exception.status_code, 403)
        with self.assertRaises(HTTPException) as li_super:
            assert_can_edit_table_c_module(li, other, "supervision")
        self.assertEqual(li_super.exception.status_code, 403)
        with self.assertRaises(HTTPException) as lin_self:
            assert_can_edit_table_c_module(lin, lin.id, "supervision")
        self.assertEqual(lin_self.exception.status_code, 403)

    def test_checker_fix8_owasp_csv_sanitization(self) -> None:
        from app.exporters import _safe_csv_cell
        self.assertEqual(_safe_csv_cell("=SUM(A1:A2)"), "'=SUM(A1:A2)")
        self.assertEqual(_safe_csv_cell("+1+1"), "'+1+1")
        self.assertEqual(_safe_csv_cell("@cmd"), "'@cmd")
        self.assertEqual(_safe_csv_cell("-0+1"), "'-0+1")
        self.assertEqual(_safe_csv_cell("\t=1+1"), "'\t=1+1")
        # Plain negative numbers must NOT be prefixed with quote
        self.assertEqual(_safe_csv_cell("-12.5"), "-12.5")
        self.assertEqual(_safe_csv_cell(-3.2), "-3.2")

    def test_clean_initial_state_then_progressive_auto_ranking(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            clean_db = Path(td) / "clean_init.db"
            init_db(clean_db)
            with get_conn(clean_db) as conn:
                sres = seed_database(conn)  # default include_demo_data=False
                self.assertFalse(sres["demo_data"])
                cid = int(sres["cycle_id"])
                data0 = evaluate_cycle(conn, cid)
                self.assertEqual(data0["summary"]["faculty_count"], 16)
                self.assertEqual(data0["summary"]["ranked_count"], 0)
                self.assertEqual(data0["summary"]["excellent_cap"], 0)
                self.assertEqual(data0["summary"]["valid_resident_eval_total"], 0)
                self.assertEqual(data0["summary"]["data_insufficient_count"], 0)
                self.assertEqual(data0["summary"]["avg_weighted_total"], 0.0)
                self.assertIsNone(data0["summary"]["dept_resident_median"])
                self.assertTrue(all(r["grade"] == "待评" and r["rank"] is None and r["weighted_total"] is None for r in data0["leaderboard"]))

                # After 3 Table A + Table B + approved Table C for 黄晓敏 (id=8 in DB order -> pick by emp_code)
                fid = int(conn.execute("SELECT id FROM faculty_roster WHERE emp_code = '2007112'").fetchone()["id"])
                for idx in range(3):
                    conn.execute(
                        """
                        INSERT INTO table_a_resident_evals (
                            cycle_id, faculty_id, rater_code, rotation_month,
                            attitude_score, content_score, method_score, effect_score,
                            total_score, is_valid, invalid_reason, comments, created_at
                        ) VALUES (?, ?, ?, '2026-12', 23, 23, 23, 23, 92, 1, '', '', '2026-12-08T00:00:00Z')
                        """,
                        (cid, fid, f"X2026-90{idx}"),
                    )
                conn.execute(
                    """
                    INSERT INTO table_c_mgmt_evals (
                        cycle_id, faculty_id, ethics_awareness, teaching_activity, teaching_norm,
                        meeting_coop, supervision_cap, research_dev, base_score, bonus_score,
                        mgmt_total, veto_flag, evidence_note,
                        ethics_deduct, ethics_note, sched_status, n_skill, research_score,
                        exam_deduct, norm_deduct, meeting_attend, meeting_deduct, super_raw,
                        review_status, updated_at
                    ) VALUES (?, ?, 10, 30, 30, 0, 14, 8, 92, 0, 92, 0, '现场督导依据',
                              0, '现场督导依据', '正常排课', 5, 8, 0, 0, '否', 0, '14',
                              'approved', '2026-12-08T00:00:00Z')
                    """,
                    (cid, fid),
                )
                data1 = evaluate_cycle(conn, cid)
                self.assertEqual(data1["summary"]["ranked_count"], 1)
                self.assertEqual(data1["summary"]["excellent_cap"], 1)
                row = next(r for r in data1["leaderboard"] if r["faculty_id"] == fid)
                self.assertEqual(row["rank"], 1)
                self.assertAlmostEqual(row["weighted_total"], 92.0, places=1)
                self.assertEqual(row["grade"], "优秀")


if __name__ == "__main__":
    unittest.main()
