from fastapi import APIRouter, File, Request, UploadFile

from ..errors import api_error
from ..inference import InferenceError, stage_note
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
    data = await file.read(MAX_PHOTO_BYTES + 1)
    if len(data) > MAX_PHOTO_BYTES:
        api_error(413, "photo_too_large", "The photo is over 5 MB. Try a smaller one.")
    try:
        probs = classifier.predict(data)
    except InferenceError:
        api_error(422, "photo_unreadable", "Couldn't read that photo. Try again in better light.")

    probabilities = {stage: float(value) for stage, value in zip(classifier.stages, probs, strict=True)}
    top_stage = max(probabilities, key=probabilities.get)
    confidence = probabilities[top_stage]
    needs_check, note = stage_note(
        top_stage, confidence, request.app.state.config.assumptions.human_check_below_confidence
    )
    return ScanOut(
        stage_probs=StageProbs(**probabilities),
        top_stage=top_stage,  # type: ignore[arg-type]
        confidence=round(confidence, 4),
        needs_human_check=needs_check,
        note=note,
        model_version="mobilenet_v3_small-tomato-v1",
    )
