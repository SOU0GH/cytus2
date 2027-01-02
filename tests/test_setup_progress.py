"""Progress should reflect finished work and should not claim success early."""
import setup_progress as status


def test_weighted_progress(monkeypatch):
    monkeypatch.setenv("CYTUS2_PROGRESS", "1")
    output = []
    monkeypatch.setattr(status, "show", lambda text, final=False: output.append((text, final)))
    now = iter([0, 1, 3])
    monkeypatch.setattr(status.time, "monotonic", lambda: next(now))
    assert list(status.progress([1, 3], "APK", weight=lambda item: item)) == [1, 3]
    assert "0/2" in output[0][0]
    assert "25.0%" in output[1][0] and not output[1][1]
    assert "100.0%" in output[-1][0] and output[-1][1]
    assert "100.0%" not in status.bar(99999, 100000)


def test_progress_preserves_lazy_iterators(monkeypatch, capsys):
    monkeypatch.delenv("CYTUS2_PROGRESS", raising=False)
    assert list(status.progress(iter([1, 2]), "files")) == [1, 2]
    assert capsys.readouterr().out == ""
