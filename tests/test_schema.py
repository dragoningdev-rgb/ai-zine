"""Schema integrity tests for generated web/data JSON artifacts (AC2)."""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from pipeline.config import DATA_DIR, EDITIONS_DIR
from pipeline.schema import Edition, PicksArchive, RadarData


def test_index_json_valid_and_sorted() -> None:
    index_path = DATA_DIR / "index.json"
    assert index_path.exists(), "web/data/index.json is missing"

    dates = json.loads(index_path.read_text(encoding="utf-8"))
    assert isinstance(dates, list) and len(dates) >= 1
    for date_str in dates:
        assert re.match(r"^\d{4}-\d{2}-\d{2}$", date_str)
        assert (EDITIONS_DIR / f"{date_str}.json").exists(), f"Missing edition for {date_str}"
    assert dates == sorted(dates, reverse=True)


def test_all_editions_match_schema() -> None:
    edition_files = sorted(EDITIONS_DIR.glob("*.json"))
    assert len(edition_files) >= 1, "No edition files found"

    for path in edition_files:
        payload = json.loads(path.read_text(encoding="utf-8"))
        edition = Edition.model_validate(payload)
        assert edition.date == path.stem
        assert 1 <= len(edition.brief.hero_news.summary) <= 3
        assert 1 <= len(edition.brief.hot_issue.summary) <= 3


def test_picks_archive_schema_and_unique_ids() -> None:
    picks_path = DATA_DIR / "picks.json"
    assert picks_path.exists(), "web/data/picks.json is missing"

    payload = json.loads(picks_path.read_text(encoding="utf-8"))
    archive = PicksArchive.model_validate(payload)
    ids = [item.id for item in archive.items]
    assert len(ids) == len(set(ids)), "Duplicate item IDs in picks.json"


def test_radar_json_schema() -> None:
    radar_path = DATA_DIR / "radar.json"
    assert radar_path.exists(), "web/data/radar.json is missing"

    payload = json.loads(radar_path.read_text(encoding="utf-8"))
    radar = RadarData.model_validate(payload)
    assert len(radar.github_trending_top5) == 5
    assert 5 <= len(radar.major_models) <= 10
    assert 5 <= len(radar.onprem_models) <= 10


def test_invalid_edition_rejected_by_schema() -> None:
    with pytest.raises(ValidationError):
        Edition.model_validate({"date": "2026/11/26", "issue_no": 0, "brief": {}})


def test_takeaway_field_is_optional_for_backward_compatibility() -> None:
    from pipeline.schema import HeroNews, HotIssue

    hero_without = HeroNews(
        id="n1", title="제목", summary=["1줄"], source="GeekNews", url="https://example.com"
    )
    assert hero_without.takeaway is None

    hot_with = HotIssue(
        id="n2",
        title="제목",
        summary=["1줄"],
        takeaway="사내 코드 리뷰 파이프라인 비용을 절반으로 줄일 수 있습니다.",
        source="HN",
        url="https://example.com",
    )
    assert hot_with.takeaway is not None


def test_fallback_curate_and_publish_without_api_key(tmp_path: Path) -> None:
    """Verify AC3: missing/invalid API keys gracefully produce valid Edition + picks + index."""
    from pipeline.build_data import publish_edition
    from pipeline.collect import RawItem
    from pipeline.curate import curate_edition

    sample_items = [
        RawItem(
            title="Open-Weight Coding Model Hits New SOTA",
            url="https://example.com/sota",
            source="GeekNews",
            kind="news",
            summary="A lightweight 32B model matches frontier coding accuracy.",
            score=150,
            comments=60,
        ),
        RawItem(
            title="Agent Sandbox Debate on HN",
            url="https://news.ycombinator.com/item?id=999",
            source="Hacker News",
            kind="community",
            summary="Developers debate read-only defaults for coding agents.",
            score=210,
            comments=140,
        ),
    ]

    edition = curate_edition(
        sample_items,
        date_str="2026-11-27",
        issue_no=3,
        gemini_api_key="",
        openai_api_key="",
    )
    out_path = publish_edition(edition, data_dir=tmp_path)
    assert out_path.exists()

    saved_edition = Edition.model_validate(json.loads(out_path.read_text(encoding="utf-8")))
    assert saved_edition.date == "2026-11-27"
    assert saved_edition.issue_no == 3

    saved_picks = PicksArchive.model_validate(
        json.loads((tmp_path / "picks.json").read_text(encoding="utf-8"))
    )
    assert len(saved_picks.items) == 2

    saved_index = json.loads((tmp_path / "index.json").read_text(encoding="utf-8"))
    assert saved_index == ["2026-11-27"]


def test_gemini_http_error_logs_status_code_and_falls_back(caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify Gemini API error rotates through candidate models, logs HTTP status, masks key, and falls back cleanly."""
    import time
    from unittest.mock import MagicMock

    import requests

    import pipeline.curate as curate_mod
    from pipeline.collect import RawItem
    from pipeline.curate import curate_edition

    curate_mod._DISCOVERED_MODELS_CACHE.clear()
    monkeypatch.setattr(time, "sleep", lambda s: None)

    fake_list = MagicMock(ok=True, status_code=200)
    fake_list.json.return_value = {
        "models": [
            {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
        ]
    }
    monkeypatch.setattr(requests, "get", lambda *a, **kw: fake_list)

    fake_resp = MagicMock()
    fake_resp.ok = False
    fake_resp.status_code = 429
    fake_resp.text = '{"error": {"code": 429, "message": "Quota exceeded for key SECRET_KEY_123"}}'
    monkeypatch.setattr(requests, "post", lambda *a, **kw: fake_resp)

    items = [RawItem(title="Test AI News", url="https://example.com/ai", source="GeekNews", summary="Detailed summary")]
    with caplog.at_level("WARNING"):
        edition = curate_edition(items, date_str="2026-11-27", issue_no=3, gemini_api_key="SECRET_KEY_123", openai_api_key="")

    assert edition.date == "2026-11-27"
    assert "Switching model: gemini-3.8-flash -> gemini-3.5-flash-lite" in caplog.text
    assert "status=429" in caplog.text
    assert "SECRET_KEY_123" not in caplog.text
    assert "***REDACTED***" in caplog.text


def test_gemini_503_rotates_to_next_flash_lite_model(caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify HTTP 503 on gemini-3.8-flash retries once (3s) then switches to flash-lite and succeeds."""
    import time
    from unittest.mock import MagicMock

    import requests

    import pipeline.curate as curate_mod
    from pipeline.curate import _call_gemini_with_rotation

    curate_mod._DISCOVERED_MODELS_CACHE.clear()
    sleeps = []
    monkeypatch.setattr(time, "sleep", lambda s: sleeps.append(s))

    fake_list = MagicMock(ok=True, status_code=200)
    fake_list.json.return_value = {
        "models": [
            {"name": "models/gemini-3.8-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3.5-pro", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-embedding-001", "supportedGenerationMethods": ["embedContent"]},
        ]
    }
    monkeypatch.setattr(requests, "get", lambda *a, **kw: fake_list)

    def fake_post(url: str, *args, **kwargs):
        resp = MagicMock()
        if "gemini-3.8-flash" in url:
            resp.ok = False
            resp.status_code = 503
            resp.text = '{"error": {"code": 503, "message": "high demand"}}'
            return resp
        resp.ok = True
        resp.status_code = 200
        resp.json.return_value = {"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]}
        return resp

    monkeypatch.setattr(requests, "post", fake_post)

    with caplog.at_level("INFO"):
        text, used_model = _call_gemini_with_rotation("hello", "KEY_503", "gemini-3.8-flash")

    assert text == '{"ok": true}'
    assert used_model == "gemini-3.5-flash-lite"
    assert sleeps == [3.0]
    assert "Switching model: gemini-3.8-flash -> gemini-3.5-flash-lite" in caplog.text


def test_publish_edition_protects_existing_korean_edition_from_fallback(tmp_path: Path) -> None:
    """Verify fallback run never overwrites an existing valid Korean edition."""
    from pipeline.build_data import publish_edition
    from pipeline.curate import build_fallback_edition

    good_edition = build_fallback_edition([], date_str="2026-11-28", issue_no=4)
    good_edition.brief.hero_news.title = "정상 한글 LLM 발행 헤드라인"
    good_edition.brief.hero_news.summary = ["실제 번역 요약 1줄", "실제 번역 요약 2줄", "실제 번역 요약 3줄"]
    publish_edition(good_edition, data_dir=tmp_path, is_fallback=False)

    fallback_ed = build_fallback_edition([], date_str="2026-11-28", issue_no=4)
    fallback_ed.brief.hero_news.title = "English fallback title"
    publish_edition(fallback_ed, data_dir=tmp_path, is_fallback=True)

    saved = Edition.model_validate(json.loads((tmp_path / "editions" / "2026-11-28.json").read_text(encoding="utf-8")))
    assert saved.brief.hero_news.title == "정상 한글 LLM 발행 헤드라인"


def test_update_radar_preserves_existing_korean_repo_summary_on_llm_failure(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify radar.json keeps existing Korean repo description & detail_summary when LLM fails."""
    from pipeline.build_data import update_radar
    from pipeline.collect import RawItem
    import pipeline.build_data as bd

    gh_items = [
        RawItem(title=f"org/repo-{i}", url=f"https://github.com/org/repo-{i}", source="GitHub Trending", kind="tool", summary=f"English desc {i}", score=500, extra={"repo_name": f"org/repo-{i}", "stars": 500, "language": "Python"})
        for i in range(1, 6)
    ]

    # 1차: LLM 성공으로 한글 설명 + 상세 요약 저장
    monkeypatch.setattr(
        bd,
        "summarize_github_repos",
        lambda repos: {
            "org/repo-1": {
                "description": "기존 한글 1줄 요약",
                "detail_summary": {
                    "what_how": "기존 핵심 원리",
                    "reactions": "기존 개발자 반응",
                    "use_case": "기존 실무 활용",
                },
            }
        },
    )
    update_radar(gh_items, date_str="2026-11-26", data_dir=tmp_path)

    # 2차: LLM 실패({}) 시에도 기존 한글 설명과 상세 요약이 보존되어야 함
    monkeypatch.setattr(bd, "summarize_github_repos", lambda repos: {})
    radar_path = update_radar(gh_items, date_str="2026-11-26", data_dir=tmp_path)
    assert radar_path is not None
    radar = RadarData.model_validate(json.loads(radar_path.read_text(encoding="utf-8")))
    assert radar.github_trending_top5[0].description == "기존 한글 1줄 요약"
    assert radar.github_trending_top5[0].detail_summary is not None
    assert radar.github_trending_top5[0].detail_summary.reactions == "기존 개발자 반응"


def test_update_radar_computes_real_deltas(tmp_path: Path) -> None:
    """Verify update_radar writes major/on-prem models and computes week-over-week rank deltas."""
    from pipeline.build_data import update_radar
    from pipeline.collect import RawItem

    gh_items = [
        RawItem(title=f"org/repo-{i}", url=f"https://github.com/org/repo-{i}", source="GitHub Trending", kind="tool", summary=f"AI tool {i}", score=1000 - i * 10, extra={"repo_name": f"org/repo-{i}", "stars": 1000 - i * 10, "language": "Python"})
        for i in range(1, 6)
    ]
    major_w1 = [
        {
            "name": "ModelA",
            "provider": "Google",
            "context_window": "1M",
            "input_price": "$1.25",
            "output_price": "$10.0",
            "released_at": "2026-10-01",
        }
    ]
    onprem_w1 = [
        {
            "name": "Qwen-32B",
            "org": "Qwen",
            "license": "Apache 2.0",
            "params_vram": "32B · VRAM ~64GB",
            "vllm_supported": True,
            "trending_score": 420.0,
            "likes": 4000,
        }
    ]
    update_radar(gh_items, major_models=major_w1, onprem_models=onprem_w1, date_str="2026-11-23", data_dir=tmp_path)

    major_w2 = [
        {
            "name": "ModelB",
            "provider": "Anthropic",
            "context_window": "200K",
            "input_price": "$3.00",
            "output_price": "$15.0",
            "released_at": "2026-11-10",
        },
        major_w1[0],
    ]
    radar_path = update_radar(gh_items, major_models=major_w2, onprem_models=onprem_w1, date_str="2026-11-30", data_dir=tmp_path)
    assert radar_path is not None

    radar = RadarData.model_validate(json.loads(radar_path.read_text(encoding="utf-8")))
    assert radar.major_models[0].name == "ModelB"
    assert radar.major_models[0].delta == "NEW"
    assert radar.major_models[1].name == "ModelA"
    assert radar.major_models[1].delta == -1
    assert radar.onprem_models[0].license == "Apache 2.0"
    assert radar.onprem_models[0].vllm_supported is True


def test_gemini_404_discovers_available_flash_model(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify HTTP 404 on primary model triggers v1beta/models discovery and succeeds with live Flash model."""
    from unittest.mock import MagicMock

    import requests

    from pipeline.curate import _call_gemini_smart

    called_urls = []

    def fake_post(url: str, *args, **kwargs):
        called_urls.append(url)
        resp = MagicMock()
        if "gemini-3.8-flash" in url:
            resp.ok = False
            resp.status_code = 404
            resp.text = '{"error": {"code": 404, "message": "models/gemini-3.8-flash is not found"}}'
            return resp
        resp.ok = True
        resp.status_code = 200
        resp.json.return_value = {"candidates": [{"content": {"parts": [{"text": '{"ok": true}'}]}}]}
        return resp

    def fake_get(url: str, *args, **kwargs):
        resp = MagicMock()
        resp.ok = True
        resp.status_code = 200
        resp.json.return_value = {
            "models": [
                {"name": "models/gemini-2.0-flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.0-flash", "supportedGenerationMethods": ["generateContent"]},
            ]
        }
        return resp

    monkeypatch.setattr(requests, "post", fake_post)
    monkeypatch.setattr(requests, "get", fake_get)

    out = _call_gemini_smart("hello", "FAKE_KEY", "gemini-3.8-flash")
    assert out == '{"ok": true}'
    assert any("gemini-3.8-flash" in u for u in called_urls)
    assert any("gemini-3.0-flash" in u for u in called_urls)


def test_study_json_schema_and_seed_quality() -> None:
    """Verify web/data/study.json schema integrity, 12+ seed episodes across 4 categories, and 60+ topic pool."""
    from collections import Counter

    from pipeline.schema import StudyArchive
    from pipeline.study_topics import STUDY_CATEGORIES, STUDY_TOPICS

    # 주제 풀 검증: 60개 이상, 중복 topic_id 0건, 4개 카테고리 모두 포함
    assert len(STUDY_TOPICS) >= 60
    topic_ids = [t["topic_id"] for t in STUDY_TOPICS]
    assert len(topic_ids) == len(set(topic_ids))
    assert set(t["category"] for t in STUDY_TOPICS) == set(STUDY_CATEGORIES)

    study_path = DATA_DIR / "study.json"
    assert study_path.exists(), "web/data/study.json is missing"

    archive = StudyArchive.model_validate(json.loads(study_path.read_text(encoding="utf-8")))
    assert len(archive.items) >= 12
    assert len({it.id for it in archive.items}) == len(archive.items)
    assert len({it.topic_id for it in archive.items}) == len(archive.items)

    counts = Counter(it.category for it in archive.items)
    for cat in STUDY_CATEGORIES:
        assert counts[cat] >= 3, f"Expected at least 3 seed episodes for {cat}, got {counts[cat]}"


def test_append_daily_study_article_skips_duplicate_and_protects_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify duplicate date is skipped and failed LLM generation never damages existing study.json."""
    import shutil

    import pipeline.build_data as bd

    shutil.copy(DATA_DIR / "study.json", tmp_path / "study.json")
    before = (tmp_path / "study.json").read_text(encoding="utf-8")

    # 1) 이미 존재하는 날짜(2026-11-30)는 중복 생성 스킵
    assert bd.append_daily_study_article("2026-11-30", data_dir=tmp_path) is None
    assert (tmp_path / "study.json").read_text(encoding="utf-8") == before

    # 2) 새 날짜에서 LLM 생성이 실패(None)해도 기존 study.json은 그대로 보존
    monkeypatch.setattr(bd, "generate_study_article", lambda topic, date_str: None)
    assert bd.append_daily_study_article("2026-12-01", data_dir=tmp_path) is None
    assert (tmp_path / "study.json").read_text(encoding="utf-8") == before


def test_mindset_json_schema_and_seed_quality() -> None:
    """Verify web/data/mindset.json schema integrity and 7+ seed cards."""
    from pipeline.schema import MindsetArchive

    mindset_path = DATA_DIR / "mindset.json"
    assert mindset_path.exists(), "web/data/mindset.json is missing"

    archive = MindsetArchive.model_validate(json.loads(mindset_path.read_text(encoding="utf-8")))
    assert len(archive.items) >= 7
    assert len({it.id for it in archive.items}) == len(archive.items)
    for card in archive.items:
        assert len(card.tiki_taka.witty_replies) == 2


def test_append_daily_mindset_card_skips_duplicate_and_protects_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify duplicate date is skipped and failed LLM generation never damages existing mindset.json."""
    import shutil

    import pipeline.build_data as bd

    shutil.copy(DATA_DIR / "mindset.json", tmp_path / "mindset.json")
    before = (tmp_path / "mindset.json").read_text(encoding="utf-8")

    # 1) 이미 존재하는 날짜(2026-12-01)는 중복 생성 스킵
    assert bd.append_daily_mindset_card("2026-12-01", data_dir=tmp_path) is None
    assert (tmp_path / "mindset.json").read_text(encoding="utf-8") == before

    # 2) 새 날짜에서 LLM 생성이 실패(None)해도 기존 mindset.json은 그대로 보존
    monkeypatch.setattr(bd, "generate_mindset_card", lambda date_str, existing_situations=None: None)
    assert bd.append_daily_mindset_card("2026-12-02", data_dir=tmp_path) is None
    assert (tmp_path / "mindset.json").read_text(encoding="utf-8") == before
