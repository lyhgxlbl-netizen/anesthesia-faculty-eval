"""Pydantic models for Table A (resident 50%), stored Table B, Table C (management 50%), and PII guardrails."""
from __future__ import annotations

import re
from typing import Literal
from pydantic import BaseModel, Field, field_validator

_MOBILE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
_IDCARD_RE = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")
_PATIENT_ID_RE = re.compile(r"(住院号|病历号|患者姓名|病人姓名)\s*[:：]?\s*[\u4e00-\u9fa5A-Za-z0-9]{2,}")


def assert_no_pii(text: str, field_name: str = "内容") -> str:
    if not text:
        return text
    if _MOBILE_RE.search(text):
        raise ValueError(f"{field_name}包含疑似 11 位手机号，触发隐私脱敏红线拦截")
    if _IDCARD_RE.search(text):
        raise ValueError(f"{field_name}包含疑似 18 位身份证号，触发隐私脱敏红线拦截")
    if _PATIENT_ID_RE.search(text):
        raise ValueError(f"{field_name}包含疑似患者姓名或住院/病历号，触发医疗脱敏红线拦截")
    return text.strip()


class FacultyCreate(BaseModel):
    emp_code: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=2, max_length=32)
    title: str = Field(default="主治医师", max_length=32)
    teach_years: int = Field(default=5, ge=0, le=50)
    role_label: str = Field(default="带教老师", max_length=48)
    system_role: Literal["secretary", "director", "supervisor", "teacher"] = "teacher"
    is_teaching_group: bool = False
    is_mentor: bool = False
    active_months: int = Field(default=12, ge=0, le=12)
    leave_note: str = Field(default="", max_length=200)
    trainee_months: int = Field(default=0, ge=0, le=36)

    @field_validator("emp_code", "name", "title", "role_label", "leave_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "师资字段")


class FacultyUpdate(BaseModel):
    emp_code: str | None = Field(default=None, min_length=2, max_length=32)
    name: str | None = Field(default=None, min_length=2, max_length=32)
    title: str | None = Field(default=None, max_length=32)
    teach_years: int | None = Field(default=None, ge=0, le=50)
    role_label: str | None = Field(default=None, max_length=48)
    system_role: Literal["secretary", "director", "supervisor", "teacher"] | None = None
    is_teaching_group: bool | None = None
    is_mentor: bool | None = None
    active_months: int | None = Field(default=None, ge=0, le=12)
    leave_note: str | None = Field(default=None, max_length=200)
    trainee_months: int | None = Field(default=None, ge=0, le=36)
    status: Literal["active", "inactive"] | None = None

    @field_validator("emp_code", "name", "title", "role_label", "leave_note")
    @classmethod
    def check_pii(cls, v: str | None) -> str | None:
        return assert_no_pii(v, "师资字段") if v is not None else None


# 表A：规培学员匿名评价（50%）
class ResidentEvalCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    rater_code: str = Field(..., min_length=2, max_length=32, description="匿名流水号如 X2026-001，严禁真实姓名")
    rotation_month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    attitude_score: float = Field(..., ge=0, le=25)
    content_score: float = Field(..., ge=0, le=25)
    method_score: float = Field(..., ge=0, le=25)
    effect_score: float = Field(..., ge=0, le=25)
    comments: str = Field(default="", max_length=500)

    @field_validator("rater_code", "comments")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "学员评价")

    @field_validator("rater_code")
    @classmethod
    def check_anonymous_code(cls, v: str) -> str:
        if re.search(r"[\u4e00-\u9fa5]", v):
            raise ValueError("评价人编号须使用匿名流水号/脱敏学号（如 X2026-001），严禁填写真实中文姓名")
        return v.strip()


class ResidentRosterRow(BaseModel):
    emp_code: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=1, max_length=32)


class ResidentRosterImport(BaseModel):
    students: list[ResidentRosterRow]
    rotate: bool = False


class ResidentEvalValidityUpdate(BaseModel):
    is_valid: bool
    invalid_reason: str = Field(default="", max_length=200)

    @field_validator("invalid_reason")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "剔除原因")


# 表B：教师自评与同行互评（接口保留；第一版年度加权不计入）
class TableBEvalCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    eval_type: Literal["self", "peer"]
    investment_score: float = Field(..., ge=0, le=30)      # 教学投入(30)
    ability_score: float = Field(..., ge=0, le=40)         # 教学能力(40)
    research_collab_score: float = Field(..., ge=0, le=20) # 教研协作(20)
    ethics_score: float = Field(..., ge=0, le=10)          # 师德师风(10)
    comments: str = Field(default="", max_length=500)

    @field_validator("comments")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "表B意见建议")


# 表B：教管小组客观细化考核（6大模块直合100分 + 5位教管分工录入 + 基地主任/科教科终审）
class TableCMgmtUpsert(BaseModel):
    cycle_id: int
    faculty_id: int
    ethics_deduct: float = Field(default=0.0, ge=0, le=10)
    ethics_note: str = Field(default="", max_length=300)
    sched_status: Literal["正常排课", "客观未排课"] = "正常排课"
    n_skill: int = Field(default=0, ge=0, le=50)
    n_round: int = Field(default=0, ge=0, le=50)
    n_case: int = Field(default=0, ge=0, le=50)
    n_lecture: int = Field(default=0, ge=0, le=50)
    n_super: int = Field(default=0, ge=0, le=50)
    research_detail: str = Field(default="", max_length=300)
    research_score: float = Field(default=0.0, ge=0, le=10)
    act_note: str = Field(default="", max_length=300)
    exam_deduct: float = Field(default=0.0, ge=0, le=30)
    norm_deduct: float = Field(default=0.0, ge=0, le=30)
    norm_note: str = Field(default="", max_length=300)
    meeting_attend: Literal["是", "否"] = "是"
    meeting_deduct: float = Field(default=0.0, ge=0, le=5)
    meeting_note: str = Field(default="", max_length=300)
    super_raw: str = Field(default="未评分", max_length=32)
    super_note: str = Field(default="", max_length=300)
    veto_flag: bool = False
    evidence_note: str = Field(default="", max_length=500)

    @field_validator(
        "ethics_note", "research_detail", "act_note", "norm_note",
        "meeting_note", "super_raw", "super_note", "evidence_note",
    )
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "表B依据说明")


class TableCModulePatch(BaseModel):
    cycle_id: int
    faculty_id: int
    module: Literal["ethics", "activity_research", "norm_exam", "meeting", "supervision"]
    ethics_deduct: float | None = Field(default=None, ge=0, le=10)
    ethics_note: str | None = Field(default=None, max_length=300)
    sched_status: Literal["正常排课", "客观未排课"] | None = None
    n_skill: int | None = Field(default=None, ge=0, le=50)
    n_round: int | None = Field(default=None, ge=0, le=50)
    n_case: int | None = Field(default=None, ge=0, le=50)
    n_lecture: int | None = Field(default=None, ge=0, le=50)
    n_super: int | None = Field(default=None, ge=0, le=50)
    research_detail: str | None = Field(default=None, max_length=300)
    research_score: float | None = Field(default=None, ge=0, le=10)
    act_note: str | None = Field(default=None, max_length=300)
    exam_deduct: float | None = Field(default=None, ge=0, le=30)
    norm_deduct: float | None = Field(default=None, ge=0, le=30)
    norm_note: str | None = Field(default=None, max_length=300)
    meeting_attend: Literal["是", "否"] | None = None
    meeting_deduct: float | None = Field(default=None, ge=0, le=5)
    meeting_note: str | None = Field(default=None, max_length=300)
    super_raw: str | None = Field(default=None, max_length=32)
    super_note: str | None = Field(default=None, max_length=300)
    exam_screenshots: list[dict] | None = None

    @field_validator(
        "ethics_note", "research_detail", "act_note", "norm_note",
        "meeting_note", "super_raw", "super_note",
    )
    @classmethod
    def check_pii(cls, v: str | None) -> str | None:
        return assert_no_pii(v, "表B模块依据") if v is not None else None


class TableCVetoUpdate(BaseModel):
    veto_flag: bool


class ReviewDecision(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str = Field(default="", max_length=300)

    @field_validator("review_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "复核意见")


class ActivityCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    activity_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    activity_type: Literal["小讲课", "病例讨论", "教学查房", "技能培训", "情景模拟"]
    topic: str = Field(..., min_length=2, max_length=160)
    gate_scheduled: bool = True
    gate_qr_checkin: bool = True
    attendee_count: int = Field(default=5, ge=0, le=200)
    duration_min: int = Field(default=45, ge=0, le=300)
    gate_artifacts: bool = True

    @field_validator("topic")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "教学活动")


class SupervisionCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    eval_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    rubric_type: Literal["attachment8_round", "skill_412"]
    prep_score: float = Field(default=0, ge=0, le=20)
    impl_score: float = Field(default=0, ge=0, le=50)
    skill_score: float = Field(default=0, ge=0, le=16)
    impression_score: float = Field(default=0, ge=0, le=14)
    turned_into_lecture: bool = False
    skill_comm: float = Field(default=0, ge=0, le=1)
    skill_safety: float = Field(default=0, ge=0, le=1)
    skill_question: float = Field(default=0, ge=0, le=1)
    skill_feedback: float = Field(default=0, ge=0, le=2)
    is_remedial_followup: bool = False
    comments: str = Field(..., min_length=4, max_length=500)

    @field_validator("comments")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "督导意见")


class AppealCreate(BaseModel):
    cycle_id: int
    target_table: str = Field(..., min_length=2, max_length=64)
    reason: str = Field(..., min_length=6, max_length=500)

    @field_validator("target_table", "reason")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "申诉内容")


class AppealResolve(BaseModel):
    status: Literal["resolved", "rejected"]
    resolution_note: str = Field(..., min_length=2, max_length=300)

    @field_validator("resolution_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "申诉处理意见")
