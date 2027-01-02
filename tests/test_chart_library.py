"""Synthetic bundle fixture: a base recording and one exclusive difficulty."""

import json
import struct
import sys
from types import SimpleNamespace

from chart_library import DIFFICULTIES, build_charts, pack_marks, sprite_frames, special_chart
from chart_animations import sprite_keys


def test_detect_special_charts():
    normal = {"page_list": [{"PositionFunction": {"Arguments": [1, 0]}}],
              "event_order_list": [{"event_list": [{"type": 1}]}]}
    assert not special_chart(normal)
    assert special_chart({"is_start_without_ui": True})
    assert special_chart({"page_list": [{"PositionFunction": {"Arguments": [0, 0]}}]})
    assert special_chart({"event_order_list": [{"event_list": [{"type": 8}]}]})


def test_sprite_clip_preserves_loop_and_key_times():
    def bits(number):
        return int.from_bytes(struct.pack("<f", number), "little")

    raw = [bits(-1000), 1, 0, 0, 0, 0, bits(0),
           bits(0.033333), 1, 0, 0, 0, 0, bits(1),
           bits(0.1), 1, 0, 0, 0, 0, bits(2)]
    clip = {"m_MuscleClip": {"m_StartTime": 0, "m_StopTime": 0.15, "m_LoopTime": True,
                            "m_Clip": {"data": {"m_StreamedClip": {"data": raw}}}}}
    assert sprite_keys(clip, [None, 30, 31]) == {
        "duration": .15, "loop": True, "frames": [(0, None), (.033333, 30), (.1, 31)],
    }


def test_chart_tracks_and_incremental_export(tmp_path, monkeypatch):
    song = "sample_001"
    src = tmp_path / "songdata_sample_001.ab"
    src.touch()
    tracks = [
        {"id": 5, "ext": "flac", "path": "sample_001 - Track.flac"},
        {"id": 6, "ext": "flac", "path": "sample_001_3 - Track.flac"},
    ]
    rows = [
        {"song_id": "song/" + song, "difficulty": diff, "level": "15+",
         "music_id": "sample_001_3" if diff == "Glitch" else ""}
        for diff in reversed(DIFFICULTIES)
    ]
    raw = json.dumps({"time_base": 480, "page_list": [{}], "tempo_list": [{}], "note_list": []})
    objects = [
        SimpleNamespace(type=SimpleNamespace(name="TextAsset"),
                        read=lambda n=i: SimpleNamespace(m_Name=f"{song}_{n}", m_Script=raw))
        for i in range(7)
    ]
    calls = []
    def load(path):
        calls.append(path)
        return SimpleNamespace(objects=objects)

    monkeypatch.setitem(sys.modules, "UnityPy", SimpleNamespace(load=load))
    args = ({src.name: src}, rows, tracks, tmp_path / "charts")
    result = build_charts(*args)
    assert not result["missing"]
    levels = result["songs"][song]
    assert [d["difficulty"] for d in levels] == [
        "Easy", "Hard", "Chaos", "Glitch", "Crash", "Dream", "Drop"
    ]
    assert [d["track"] for d in levels] == [5, 5, 5, 6, 5, 5, 5]
    assert json.loads((tmp_path / "charts/index.json").read_text()) == result
    assert build_charts(*args) == result
    assert len(calls) == 1
    tracks.pop()
    result = build_charts(*args)
    assert result["missing"] == [["sample_001_3", "recording"]]
    assert len(result["songs"][song]) == 6


def test_stage_marks_and_judgments():
    rows = [
        {"ext": "png", "id": n, "path": "03 ui/" + name}
        for n, name in enumerate([
            "PERFECT_Gold_top_00154_89b43f28_500x500.png",
            "neko001_s_12345678_128x128.png",
            "neko001_c047c459_128x128.png",
            "neko001_df22da9d_512x512.png",
            "PERFECT_Gold_top_00146_89b43f28_500x500.png",
            "robo001_s_12345678_128x128.png",
            "Hold_Line_Light_06e0d88c_200x21.png",
        ])
    ]
    assert sprite_frames(rows)["goldJudgment"] == [4, 0]
    assert sprite_frames(rows)["holdTrackLight"] == [6]
    tile = {**rows[-1], "path": "03 UI/sharedassets0/Hold_Line_Light_sharedassets0_-817.png"}
    assert sprite_frames([tile])["holdTrackLight"] == [6]
    assert pack_marks(rows) == {"neko001": 2, "robo001": 5}
    assert pack_marks(reversed(rows)) == pack_marks(rows)


def test_sprite_order_and_optional_inputs(tmp_path):
    rows = [{"id": v, "ext": "png", "path": f"12 sprites/Note-Click-Enter-Textures-Click_in_{v:05}_asset_2.png"}
            for v in [22, 5, 17]]
    assert sprite_frames(rows)["click"] == [5, 17, 22]
    index = build_charts({}, [{"song_id":"song/test", "difficulty":"Easy", "level":"1"}],
                         [], tmp_path)
    assert not index["songs"]
    assert index["missing"] == [["test_0","bundle"]]

def test_story_index_upgrade_keeps_regular_charts_and_bindings(tmp_path):
    from chart_library import upgrade_story_charts
    cache = tmp_path / "build/library"
    charts = cache / "charts"
    charts.mkdir(parents=True)
    old = {"songs": {"main": [{"track": 0}]}, "clips": {"click": {}}, "pivots": {"8": [3, 7]}}
    (charts / "index.json").write_text(json.dumps(old))
    entries = [{"id": 7, "src": "songdata_finalbossstage_1.ab", "ext": "flac", "thumb": ""}]
    (cache / "index.json").write_text(json.dumps(entries))
    folder = tmp_path / "cytus2_work/text/songdata_finalbossstage_1"
    folder.mkdir(parents=True)
    raw = json.dumps({"time_base": 480, "page_list": [{}], "tempo_list": [{}], "note_list": [{"tick": 0}]})
    (folder / "FinalBossStage_1_0").write_text(raw)
    upgrade_story_charts(tmp_path)
    upgrade_story_charts(tmp_path)
    result = json.loads((charts / "index.json").read_bytes())
    assert result["songs"]["main"] == old["songs"]["main"]
    assert result["clips"] == old["clips"] and result["pivots"] == old["pivots"]
    assert [d["track"] for d in result["songs"]["finalbossstage_1"]] == [7]
    assert (charts / "finalbossstage_1_0.json").read_text() == raw
