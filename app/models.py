"""Pydantic models and strict medical/personal PII guardrails."""
from __future__ import annotations

import re
from typing import Literal
from pydantic import BaseModel, Field, field_validator

# PII patterns strictly prohibited in evaluation text fields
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
    name: str | None = Field(default=None, min_length=2, max_length=32)
    title: str | None = Field(default=None, max_length=32)
    role_label: str | None = Field(default=None, max_length=48)
    system_role: Literal["secretary", "director", "supervisor", "teacher"] | None = None
    is_teaching_group: bool | None = None
    is_mentor: bool | None = None
    active_months: int | None = Field(default=None, ge=0, le=12)
    leave_note: str | None = Field(default=None, max_length=200)
    trainee_months: int | None = Field(default=None, ge=0, le=36)
    status: Literal["active", "inactive"] | None = None

    @field_validator("name", "title", "role_label", "leave_note")
    @classmethod
    def check_pii(cls, v: str | None) -> str | None:
        return assert_no_pii(v, "师资字段") if v is not None else None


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
    is_emergency_excused: bool = False
    excuse_note: str = Field(default="", max_length=200)

    @field_validator("topic", "excuse_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "教学活动记录")


class MeetingCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    meeting_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    meeting_title: str = Field(..., min_length=2, max_length=120)
    status: Literal["on_time", "late_within_10", "absent", "excused_clinical"]
    excuse_note: str = Field(default="", max_length=200)

    @field_validator("meeting_title", "excuse_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "教学会议记录")


class AuditRecordCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    month_key: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    assigned_trainees: int = Field(..., ge=0, le=30)
    timely_t7_count: int = Field(..., ge=0, le=30)
    exit_eval_submitted: int = Field(..., ge=0, le=30)
    ledger_complete_rate: float = Field(..., ge=0, le=100)
    minor_defect_count: int = Field(default=0, ge=0, le=20)
    note: str = Field(default="", max_length=200)

    @field_validator("note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "审核备注")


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


class PeerBarsCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    item_safety_modeling: int = Field(..., ge=1, le=5)
    item_case_guidance: int = Field(..., ge=1, le=5)
    item_teaching_discipline: int = Field(..., ge=1, le=5)
    item_feedback_quality: int = Field(..., ge=1, le=5)
    comments: str = Field(default="", max_length=400)

    @field_validator("comments")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "同行评语")


class SelfEvalCreate(BaseModel):
    cycle_id: int
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    self_dim1: float = Field(..., ge=0, le=100)
    self_dim2: float = Field(..., ge=0, le=100)
    self_dim3: float = Field(..., ge=0, le=100)
    reflection_note: str = Field(default="", max_length=500)

    @field_validator("reflection_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "个人反思")


class TaskCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    task_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    task_type: Literal["考官执考", "现场督导评分", "命题建库/SP案例", "入科教育/协同帮扶/改进提案"]
    title: str = Field(..., min_length=2, max_length=160)
    points: float = Field(default=25.0, ge=0, le=50)
    is_overdue_directive: bool = False

    @field_validator("title")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "教管任务标题")


class ReviewDecision(BaseModel):
    decision: Literal["approved", "rejected"]
    review_note: str = Field(default="", max_length=300)

    @field_validator("review_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "复核意见")


class GroupSlaCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    quarter: Literal["Q1", "Q2", "Q3", "Q4"]
    sla_points: float = Field(default=12.5, ge=0, le=50)
    overdue_directives: int = Field(default=0, ge=0, le=10)
    note: str = Field(default="", max_length=200)

    @field_validator("note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "季度SLA说明")


class BonusCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    category: Literal[
        "paper_core_sci",
        "paper_general",
        "grant_hospital",
        "grant_municipal",
        "grant_provincial",
        "hospital_teaching_award",
        "provincial_training_review",
        "mentor_outcome",
    ]
    title: str = Field(..., min_length=2, max_length=200)
    evidence_ref: str = Field(..., min_length=3, max_length=160)
    role_factor: Literal[1.0, 0.5, 0.3] = 1.0
    effective_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    note: str = Field(default="", max_length=240)

    @field_validator("title", "evidence_ref", "note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "加分证明")


class RedlineCreate(BaseModel):
    cycle_id: int
    faculty_id: int
    incident_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    severity: Literal["red_veto", "yellow_rectification"]
    category: Literal["重大教学事故", "严重师德违纪", "刷教分/虚假台账造假", "一般教学差错/逾期整改"]
    description: str = Field(..., min_length=6, max_length=500)
    evidence_ref: str = Field(..., min_length=3, max_length=160)
    rectification_overdue: bool = False

    @field_validator("description", "evidence_ref")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "红线举证")


class RedlineSignoff(BaseModel):
    signer_slot: Literal["teaching_director", "base_director", "edu_office"]
    confirm: bool = True


class AppealCreate(BaseModel):
    cycle_id: int
    target_dimension: str = Field(..., min_length=2, max_length=64)
    reason: str = Field(..., min_length=6, max_length=500)

    @field_validator("target_dimension", "reason")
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


class ExternalTable1Upsert(BaseModel):
    cycle_id: int
    faculty_id: int
    external_score: float = Field(..., ge=0, le=100)
    sample_n: int = Field(default=0, ge=0, le=500)
    source_note: str = Field(default="温中心医教学小程序(外部参考·权重0%)", max_length=160)

    @field_validator("source_note")
    @classmethod
    def check_pii(cls, v: str) -> str:
        return assert_no_pii(v, "外部来源说明")
