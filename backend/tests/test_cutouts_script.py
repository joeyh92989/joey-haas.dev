"""The runner-side cutout job: the quality gate's thresholds, the WebP it
writes, and the API loop against a fake API with rembg faked out."""

import importlib.util
import io
import sys
from pathlib import Path

import httpx2
import pytest
from PIL import Image, UnidentifiedImageError

SCRIPT = Path(__file__).parents[1] / "scripts" / "cutouts.py"
spec = importlib.util.spec_from_file_location("cutouts", SCRIPT)
assert spec is not None and spec.loader is not None
cutouts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cutouts)


def alpha_image(width, height, rects):
    """A 'L' image, 0 everywhere and 255 inside each (x0, y0, x1, y1)."""
    image = Image.new("L", (width, height), 0)
    for x0, y0, x1, y1 in rects:
        image.paste(255, (x0, y0, x1, y1))
    return image


def rgba(width, height, rects):
    image = Image.new("RGBA", (width, height), (10, 20, 30, 255))
    image.putalpha(alpha_image(width, height, rects))
    return image


def test_a_garment_in_the_middle_passes():
    assert cutouts.gate(alpha_image(200, 200, [(50, 50, 150, 150)])) is None


def test_foreground_under_eight_percent_is_rejected():
    # 200x200 frame: 40x40 = 1600 px = 4%
    reason = cutouts.gate(alpha_image(200, 200, [(80, 80, 120, 120)]))
    assert reason is not None and "small" in reason


def test_foreground_at_each_edge_of_the_fraction():
    # 200x200 = 40000 px. 8% = 3200 px.
    assert cutouts.gate(alpha_image(200, 200, [(0, 0, 80, 39)])) is not None  # 3120
    assert cutouts.gate(alpha_image(200, 200, [(0, 0, 80, 41)])) is None  # 3280


def test_foreground_over_eighty_five_percent_is_rejected():
    # 92% of the frame
    reason = cutouts.gate(alpha_image(200, 200, [(0, 0, 200, 184)]))
    assert reason is not None and "large" in reason
    # 80% passes
    assert cutouts.gate(alpha_image(200, 200, [(0, 0, 200, 160)])) is None


def test_touching_the_border_is_not_a_gate():
    assert cutouts.gate(alpha_image(200, 200, [(0, 0, 100, 150)])) is None


def test_more_than_four_parts_over_half_a_percent_is_rejected():
    # each 30x30 = 900 px = 2.25% of the frame. Five of them, plus the same
    # total foreground concentrated enough to pass the size gates.
    def parts(n):
        return [(10 + 35 * i, 10, 40 + 35 * i, 40) for i in range(n)] + [
            (10, 100, 190, 190)
        ]

    # the big block is one part; the small ones are 4 or 5 more
    assert cutouts.gate(alpha_image(200, 200, parts(3))) is None  # 4 parts
    reason = cutouts.gate(alpha_image(200, 200, parts(4)))  # 5 parts
    assert reason is not None and "parts" in reason


def test_specks_under_half_a_percent_do_not_count_as_parts():
    # 200x200: 0.5% = 200 px. Ten 5x5 specks (25 px) beside one big part.
    specks = [(5 + 15 * i, 5, 10 + 15 * i, 10) for i in range(10)]
    image = alpha_image(200, 200, [(50, 80, 190, 190), *specks])
    assert cutouts.gate(image) is None


def test_largest_part_under_eighty_five_percent_of_foreground_is_rejected():
    # big 100x100 plus a 4 part of 40x40 each is 4 parts; the largest holds
    # 10000/(10000+4*1600)= 61%.
    rects = [(60, 60, 160, 160), (2, 2, 42, 42), (150, 2, 190, 42)]
    rects += [(2, 150, 42, 190)]
    reason = cutouts.gate(alpha_image(200, 200, rects))
    assert reason is not None and "largest" in reason


def test_largest_part_at_eighty_five_percent_passes():
    # 100x100 = 10000 px; a second part 40x... of 1500 px: 10000/11500 = 87%
    rects = [(60, 60, 160, 160), (2, 2, 42, 39)]  # 40x37 = 1480 -> 87%
    assert cutouts.gate(alpha_image(200, 200, rects)) is None


def test_the_largest_part_boundary_is_exact_without_a_category():
    second = (0, 100, 100, 115)  # 1500 px
    # 8500 / 10000 = 85% exactly; one row less is 8400 / 9900.
    assert cutouts.gate(alpha_image(200, 200, [(0, 0, 100, 85), second])) is None
    reason = cutouts.gate(alpha_image(200, 200, [(0, 0, 100, 84), second]))
    assert reason is not None and "largest part holds" in reason


PAIR = [(0, 0, 85, 50), (100, 0, 185, 50)]  # two parts of 4250 px


def test_a_separated_pair_of_shoes_passes():
    assert cutouts.gate(alpha_image(200, 200, PAIR), "shoes") is None


@pytest.mark.parametrize("category", [None, "top"])
def test_the_same_two_parts_are_rejected_for_anything_but_shoes(category):
    reason = cutouts.gate(alpha_image(200, 200, PAIR), category)
    assert reason is not None and "largest part holds only 50%" in reason


def test_the_two_largest_parts_boundary_is_exact_for_shoes():
    third = (0, 100, 100, 115)  # 1500 px
    # 8500 / 10000 = 85% exactly; one row off a shoe is 8415 / 9915.
    assert cutouts.gate(alpha_image(200, 200, [*PAIR, third]), "shoes") is None
    short = [PAIR[0], (100, 0, 185, 49), third]
    reason = cutouts.gate(alpha_image(200, 200, short), "shoes")
    assert reason is not None and "largest part holds" in reason


def test_a_rejection_does_not_say_whether_the_garment_is_shoes():
    # The log is public: the same mask must read the same for every category.
    mask = alpha_image(200, 200, [*PAIR, (0, 100, 100, 135)])  # 3500 px
    reason = cutouts.gate(mask, "shoes")
    assert reason is not None
    assert reason == cutouts.gate(mask, None)


def test_a_single_part_passes_for_shoes():
    assert cutouts.gate(alpha_image(200, 200, [(50, 50, 150, 150)]), "shoes") is None


def test_alpha_above_half_counts_as_foreground():
    image = Image.new("L", (200, 200), 100)  # 39%: background
    image.paste(200, (50, 50, 150, 150))  # 78%: foreground
    assert cutouts.gate(image) is None
    faint = Image.new("L", (200, 200), 127)  # exactly half is not above
    assert cutouts.gate(faint) is not None


def test_a_large_alpha_is_downsampled_before_the_gate():
    image = alpha_image(1000, 1500, [(250, 400, 750, 1100)])
    assert cutouts.gate(image) is None
    small = cutouts.downsample(image)
    assert max(small.size) == 200


def test_encode_caps_the_long_edge_and_keeps_alpha():
    data = cutouts.encode_webp(rgba(1600, 1200, [(400, 300, 1200, 900)]))
    out = Image.open(io.BytesIO(data))
    assert out.format == "WEBP"
    assert out.size == (800, 600)
    assert out.mode == "RGBA"
    assert out.getchannel("A").getextrema() == (0, 255)
    assert len(data) < cutouts.MAX_BYTES


def test_encode_keeps_the_stored_size_when_given():
    data = cutouts.encode_webp(rgba(600, 400, [(100, 100, 500, 300)]), (600, 400))
    assert Image.open(io.BytesIO(data)).size == (600, 400)


def photo_bytes(width=200, height=200):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (200, 100, 50)).save(buffer, "WEBP")
    return buffer.getvalue()


class FakeApi:
    """The job routes, recording every call."""

    def __init__(
        self, pending, *, post_status=200, summary_status=200, unauthorized=False
    ):
        self.pending = pending
        self.post_status = post_status
        self.summary_status = summary_status
        self.unauthorized = unauthorized
        self.posts = []
        self.summary: bytes | None = None
        self.limit = None

    def summary_text(self) -> bytes:
        assert self.summary is not None
        return self.summary.replace(b" ", b"")

    def handler(self, request):
        path = request.url.path
        if self.unauthorized:
            return httpx2.Response(401)
        if path == "/api/closet/jobs/cutouts/pending":
            self.limit = request.url.params["limit"]
            return httpx2.Response(
                200, json={"garments": self.pending, "remaining": len(self.pending)}
            )
        if path == "/api/closet/jobs/cutouts/summary":
            self.summary = request.read()
            return httpx2.Response(self.summary_status, json={})
        if path.endswith("/photo"):
            return httpx2.Response(200, content=photo_bytes())
        self.posts.append(
            (
                path.rsplit("/", 1)[1],
                request.url.params["photo"],
                request.url.params["result"],
                request.read(),
            )
        )
        return httpx2.Response(self.post_status, json={})

    def client(self):
        return httpx2.AsyncClient(
            transport=httpx2.MockTransport(self.handler), base_url="http://api.test"
        )


def garment(identifier, md5="aa"):
    return {"garment_id": identifier, "photo": md5, "width": 200, "height": 200}


def good_cutter(_data):
    return rgba(200, 200, [(50, 50, 150, 150)])


def tiny_cutter(_data):
    return rgba(200, 200, [(90, 90, 110, 110)])


def pair_cutter(_data):
    return rgba(200, 200, PAIR)


def raising_cutter(_data):
    raise ValueError("rembg blew up")


async def run(api, cutter, cap=25):
    async with api.client() as client:
        return await cutouts.run(client, lambda: cutter, cap)


@pytest.mark.asyncio
async def test_a_clean_cutout_is_posted_ready():
    api = FakeApi([garment(7, "abc")])
    assert await run(api, good_cutter) == 0
    [(identifier, md5, result, body)] = api.posts
    assert (identifier, md5, result) == ("7", "abc", "ready")
    assert Image.open(io.BytesIO(body)).format == "WEBP"
    assert b'"ready":1' in api.summary_text()
    assert api.limit == "25"


@pytest.mark.asyncio
async def test_a_gate_failure_is_posted_rejected_with_the_cutout_body():
    api = FakeApi([garment(7)])
    assert await run(api, tiny_cutter) == 0
    [(identifier, md5, result, body)] = api.posts
    assert (identifier, md5, result) == ("7", "aa", "rejected")
    cut = Image.open(io.BytesIO(body))
    assert cut.format == "WEBP" and "A" in cut.getbands()
    assert cut.size == (200, 200)
    assert b'"rejected":1' in api.summary_text()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("extra", "expected"),
    [
        ({"category": "shoes"}, "ready"),
        ({"category": "top"}, "rejected"),
        ({"category": None}, "rejected"),
        ({}, "rejected"),  # an API that does not send the category yet
    ],
)
async def test_the_loop_passes_the_category_to_the_gate(extra, expected):
    api = FakeApi([{**garment(7), **extra}])
    assert await run(api, pair_cutter) == 0
    assert [p[2] for p in api.posts] == [expected]


@pytest.mark.asyncio
async def test_a_preview_encode_failure_still_posts_rejected_without_bytes(
    monkeypatch,
):
    def broken(_image, _size=None):
        raise RuntimeError("encoder blew up")

    monkeypatch.setattr(cutouts, "encode_webp", broken)
    api = FakeApi([garment(7)])
    assert await run(api, tiny_cutter) == 0
    [(identifier, _md5, result, body)] = api.posts
    assert (identifier, result, body) == ("7", "rejected", b"")
    assert b'"failed":0' in api.summary_text()


@pytest.mark.asyncio
async def test_an_undecodable_photo_is_posted_rejected_and_the_loop_goes_on():
    api = FakeApi([garment(1), garment(2)])
    calls = []

    def cutter(data):
        calls.append(1)
        if len(calls) == 1:
            raise UnidentifiedImageError("not an image")
        return good_cutter(data)

    assert await run(api, cutter) == 0
    assert [(p[0], p[2]) for p in api.posts] == [("1", "rejected"), ("2", "ready")]
    assert api.posts[0][3] == b""


@pytest.mark.asyncio
async def test_another_cutter_exception_is_a_failure_and_posts_nothing():
    api = FakeApi([garment(1), garment(2)])
    calls = []

    def cutter(data):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("onnx broke")
        return good_cutter(data)

    assert await run(api, cutter) == 1
    assert [(p[0], p[2]) for p in api.posts] == [("2", "ready")]
    assert b'"failed":1' in api.summary_text()


@pytest.mark.asyncio
async def test_three_cutter_exceptions_in_a_row_stop_the_run():
    api = FakeApi([garment(i) for i in range(6)])
    assert await run(api, raising_cutter) == 1
    assert api.posts == []
    summary = api.summary_text()
    assert b'"failed":3' in summary and b'"skipped":3' in summary


@pytest.mark.asyncio
async def test_a_422_on_a_ready_post_is_answered_with_rejected():
    api = FakeApi([garment(7)])
    original = api.handler

    def handler(request):
        if request.url.params.get("result") == "ready":
            api.posts.append((request.url.path.rsplit("/", 1)[1], "aa", "ready", b""))
            return httpx2.Response(422, json={})
        return original(request)

    api.handler = handler
    assert await run(api, good_cutter) == 0
    assert [(p[0], p[2]) for p in api.posts] == [("7", "ready"), ("7", "rejected")]
    assert api.posts[1][3] == b""
    assert b'"rejected":1' in api.summary_text()


@pytest.mark.asyncio
async def test_a_422_on_a_rejected_body_is_answered_with_an_empty_rejected():
    api = FakeApi([garment(7)])
    original = api.handler

    def handler(request):
        if request.url.params.get("result") == "rejected" and request.content:
            api.posts.append(
                (request.url.path.rsplit("/", 1)[1], "aa", "rejected", b"x")
            )
            return httpx2.Response(422, json={})
        return original(request)

    api.handler = handler
    assert await run(api, tiny_cutter) == 0
    assert [p[3] == b"" for p in api.posts] == [False, True]
    assert b'"rejected":1' in api.summary_text()


@pytest.mark.asyncio
async def test_the_cutter_is_not_built_when_nothing_is_pending():
    api = FakeApi([])

    def build():
        raise AssertionError("built")

    async with api.client() as client:
        assert await cutouts.run(client, build, 25) == 0


@pytest.mark.asyncio
async def test_a_cutter_that_cannot_be_built_posts_the_summary_and_exits_1():
    api = FakeApi([garment(1), garment(2)])

    def build():
        raise RuntimeError("no model")

    async with api.client() as client:
        assert await cutouts.run(client, build, 25) == 1
    assert b'"failed":2' in api.summary_text()


@pytest.mark.asyncio
async def test_the_cap_is_the_pending_limit_and_a_longer_list_is_truncated():
    api = FakeApi([garment(i) for i in range(5)])
    assert await run(api, good_cutter, cap=3) == 0
    assert api.limit == "3"
    assert len(api.posts) == 3


@pytest.mark.asyncio
async def test_a_409_means_the_photo_changed_and_is_skipped_not_failed():
    api = FakeApi([garment(7)], post_status=409)
    assert await run(api, good_cutter) == 0
    assert b'"skipped":1' in api.summary_text()


def _photo_answers(api, status):
    """Garment 7's photo fetch answers `status`; everything else is as usual."""
    original = api.handler

    def handler(request):
        if request.url.path.endswith("/7/photo"):
            return httpx2.Response(status, json={})
        return original(request)

    api.handler = handler


@pytest.mark.asyncio
async def test_a_409_on_the_photo_is_skipped_and_the_run_goes_on():
    api = FakeApi([garment(7), garment(8)])
    _photo_answers(api, 409)
    assert await run(api, good_cutter) == 0
    assert [p[0] for p in api.posts] == ["8"]
    summary = api.summary_text()
    assert b'"skipped":1' in summary and b'"failed":0' in summary
    assert b'"ready":1' in summary


@pytest.mark.asyncio
async def test_any_other_bad_photo_answer_is_failed():
    api = FakeApi([garment(7)])
    _photo_answers(api, 500)
    assert await run(api, good_cutter) == 1
    assert api.posts == []
    assert b'"failed":1' in api.summary_text()


@pytest.mark.asyncio
async def test_a_refused_post_fails_the_run():
    api = FakeApi([garment(7)], post_status=422)
    assert await run(api, good_cutter) == 1
    assert b'"failed":1' in api.summary_text()


@pytest.mark.asyncio
async def test_a_failed_summary_fails_the_run():
    api = FakeApi([garment(7)], summary_status=500)
    assert await run(api, good_cutter) == 1


@pytest.mark.asyncio
async def test_a_401_exits_3():
    api = FakeApi([garment(7)], unauthorized=True)
    assert await run(api, good_cutter) == 3
    assert api.posts == []


@pytest.mark.asyncio
async def test_nothing_pending_posts_an_empty_summary_and_exits_0():
    api = FakeApi([])
    assert await run(api, good_cutter) == 0
    assert api.posts == []
    assert api.summary is not None


def test_main_requires_the_environment(monkeypatch, capsys):
    monkeypatch.delenv("API_URL", raising=False)
    monkeypatch.delenv("JOB_TOKEN", raising=False)
    with pytest.raises(SystemExit) as exit_info:
        cutouts.main([])
    assert exit_info.value.code == 2


def test_cap_comes_from_the_environment(monkeypatch):
    monkeypatch.setenv("CUTOUT_CAP", "7")
    assert cutouts.cap_from_env() == 7
    monkeypatch.setenv("CUTOUT_CAP", "")
    assert cutouts.cap_from_env() == 25
    monkeypatch.setenv("CUTOUT_CAP", "junk")
    assert cutouts.cap_from_env() == 25
    monkeypatch.setenv("CUTOUT_CAP", "500")
    assert cutouts.cap_from_env() == 100


def test_importing_the_script_does_not_import_rembg():
    assert "rembg" not in sys.modules
    source = SCRIPT.read_text()
    assert "import rembg" not in source.split("def make_cutter")[0]


def test_the_default_cutter_uses_rembg_u2net(monkeypatch):
    seen = {}

    class FakeRembg:
        @staticmethod
        def new_session(name):
            seen["model"] = name
            return "session"

        @staticmethod
        def remove(image, session=None):
            seen["session"] = session
            return rgba(image.width, image.height, [(0, 0, 50, 50)])

    monkeypatch.setitem(sys.modules, "rembg", FakeRembg)
    cutter = cutouts.make_cutter()
    out = cutter(photo_bytes(60, 40))
    assert seen == {"model": "u2net", "session": "session"}
    assert out.size == (60, 40)
