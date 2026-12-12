from fastapi import APIRouter, File, Request, UploadFile

from ..assessment import assess_photo
from ..errors import api_error
from ..inference import MAX_PIXELS, ImageTooLargeError, InferenceError
from ..schemas import ScanOut, StageProbs
from . import error_responses

router = APIRouter(tags=["scan"])

MAX_PHOTO_BYTES = 5 * 1024 * 1024
ALLOWED_CONTENT_TYPES = ("image/jpeg", "image/png", "image/webp")


@router.post(
    "/scan",
    response_model=ScanOut,
    operation_id="scan_photo",
    summary="Photo check: a belief over three freshness stages, or 'needs a human check'.",
    responses=error_responses(413, 415, 422, 503),
)
async def scan_photo(
    request: Request,
    file: UploadFile = File(..., description="Photo of one batch: JPEG, PNG or WebP, up to 5 MB."),
) -> ScanOut:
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
        probs = classifier.predict(data)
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
    assessment = assess_photo(
        stage_probs, request.app.state.config.assumptions.human_check_below_confidence
    )
    return ScanOut(
        stage_probs=stage_probs,
        top_stage=assessment.stage,  # type: ignore[arg-type]
        confidence=assessment.confidence,
        needs_human_check=assessment.needs_human_check,
        note=assessment.note,
        model_version="mobilenet_v3_small-tomato-v1",
    )
