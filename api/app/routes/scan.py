from __future__ import annotations

from fastapi import APIRouter, File, Request, UploadFile
from starlette.concurrency import run_in_threadpool

from .. import ratelimit
from ..assessment import assess_photo
from ..errors import api_error
from ..inference import MAX_PIXELS, ImageTooLargeError, InferenceError
from ..schemas import ScanOut, StageProbs
from . import error_responses

router = APIRouter(tags=["scan"])

MAX_PHOTO_BYTES = 5 * 1024 * 1024
ALLOWED_CONTENT_TYPES = ("image/jpeg", "image/png", "image/webp")

MODEL_VERSION = "mobilenet_v3_small-produce-v2"


@router.post(
    "/scan",
    response_model=ScanOut,
    operation_id="scan_photo",
    summary="Photo check: a belief over three freshness stages, or 'needs a human check'.",
    responses={
        **error_responses(413, 415, 422, 503),
        429: {"description": "Too many photo checks from this caller; see Retry-After."},
    },
)
async def scan_photo(
    request: Request,
    file: UploadFile = File(..., description="Photo of one batch: JPEG, PNG or WebP, up to 5 MB."),
) -> ScanOut:
    # Spend the photo-check budget before touching the upload: the point of the
    # limit is that a caller cannot make this process decode a hundred images.
    # Keyed by the client when anonymous, which is how the route is normally
    # called; a vendor token would add a second dimension but the scanner is
    # deliberately usable before registration (a market-day demo).
    limit = ratelimit.scan_limit()
    if limit is not None:
        wait = ratelimit.limiter.acquire("scan", ratelimit.client_ip(request.scope), limit)
        if wait:
            api_error(
                429,
                "rate_limited",
                f"Too many photo checks. Try again in {wait} second{'s' if wait != 1 else ''}.",
            )
    classifier = getattr(request.app.state, "inference", None)
    if classifier is None:
        api_error(503, "model_unavailable", "The photo check is not loaded. Pick the stage by hand.")
    if file.content_type not in ALLOWED_CONTENT_TYPES:
        api_error(415, "unsupported_image_type", "Send a JPEG, PNG or WebP photo.")
    # Read at most one byte over the limit: a huge upload is not held in memory to
    # find out how huge it is.
    data = await file.read(MAX_PHOTO_BYTES + 1)
    if len(data) > MAX_PHOTO_BYTES:
        api_error(413, "photo_too_large", "The photo is over 5 MB. Try a smaller one.")
    try:
        # Off the event loop. Decoding a 40 MP photo and running ONNX is ~500 ms of
        # solid CPU; done inline in this `async def`, it held the loop for that whole
        # time and every other request -- /health included -- waited with it. The
        # audit measured /health stalling 543 ms behind one scan. A thread is enough:
        # Pillow and onnxruntime release the GIL around their native work, and the
        # rate limit from Phase 3 is what bounds how many of these can run at once.
        probs, produce, produce_confidence = await run_in_threadpool(classifier.classify, data)
    except ImageTooLargeError:
        api_error(
            413,
            "photo_too_large",
            f"That photo has too many pixels. Keep it under about "
            f"{MAX_PIXELS // 1_000_000} megapixels (a phone camera default is fine).",
        )
    except InferenceError:
        api_error(422, "photo_unreadable", "Couldn't read that photo. Try again in better light.")

    probabilities = {stage: float(value) for stage, value in zip(classifier.stages, probs, strict=True)}
    stage_probs = StageProbs(**probabilities)
    scanning = request.app.state.config.assumptions.scan
    assessment = assess_photo(
        stage_probs,
        scanning.human_check_below_confidence,
        min_margin=scanning.min_margin,
    )
    return ScanOut(
        stage_probs=stage_probs,
        top_stage=assessment.stage,  # type: ignore[arg-type]  # engine stage names are the API's literals
        reading=assessment.reading,  # type: ignore[arg-type]
        confidence=assessment.confidence,
        needs_human_check=assessment.needs_human_check,
        note=assessment.note,
        produce=produce,  # type: ignore[arg-type]  # labels come from the committed produce labels
        produce_confidence=produce_confidence,
        model_version=MODEL_VERSION,
    )
