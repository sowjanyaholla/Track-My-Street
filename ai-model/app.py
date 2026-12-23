
import os
from pathlib import Path
from uuid import uuid4

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.utils import secure_filename

from ai_service import detect_potholes

BASE_DIR = Path(__file__).resolve().parent
UPLOAD_FOLDER = BASE_DIR / "uploads"
RESULT_FOLDER = UPLOAD_FOLDER / "results"

ALLOWED_EXTENSIONS = {"jpg", "jpeg", "png"}
MAX_CONTENT_LENGTH = 5 * 1024 * 1024

UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
RESULT_FOLDER.mkdir(parents=True, exist_ok=True)

app = Flask(__name__)

# Allow the deployed frontend and local development.
ALLOWED_ORIGINS = [
    "https://trackmystreet.onrender.com",
    "https://track-my-street-front.onrender.com",
    "http://localhost:5173",
    "http://localhost:5174",
]

CORS(
    app,
    resources={
        r"/*": {
            "origins": ALLOWED_ORIGINS,
            "methods": ["GET", "POST", "OPTIONS"],
            "allow_headers": ["Content-Type", "Authorization"],
        }
    },
)

app.config["MAX_CONTENT_LENGTH"] = MAX_CONTENT_LENGTH


def allowed_file(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


@app.route("/", methods=["GET"])
def home():
    return jsonify({
        "success": True,
        "message": "Track My Street AI service is running.",
    })


@app.route("/health", methods=["GET"])
def health():
    return jsonify({
        "success": True,
        "message": "AI service is healthy.",
    })


@app.route("/detect", methods=["POST", "OPTIONS"])
def detect():

    if request.method == "OPTIONS":
        return "", 204

    if "image" not in request.files:
        return jsonify({
            "success": False,
            "error": "No image uploaded. Use the field name 'image'.",
        }), 400

    uploaded_file = request.files["image"]

    if not uploaded_file.filename:
        return jsonify({
            "success": False,
            "error": "Please select an image.",
        }), 400

    if not allowed_file(uploaded_file.filename):
        return jsonify({
            "success": False,
            "error": "Only JPG, JPEG, and PNG images are allowed.",
        }), 400

    safe_name = secure_filename(uploaded_file.filename)
    unique_name = f"{uuid4().hex}_{safe_name}"
    image_path = UPLOAD_FOLDER / unique_name

    try:
        uploaded_file.save(str(image_path))

        result = detect_potholes(
            str(image_path),
            str(RESULT_FOLDER),
        )

        severity = result.get("estimated_severity")

        annotated_path = result.get("annotated_image")

        annotated_filename = (
            Path(annotated_path).name if annotated_path else None
        )

        response_result = {
            "damage_detected": result.get("damage_detected", False),
            "total_detections": result.get("total_detections", 0),
            "detections": result.get("detections", []),
            "estimated_severity": severity,
            "annotated_image": (
                f"/results/{annotated_filename}"
                if annotated_filename
                else None
            ),
        }

        app.logger.info("AI detection completed: %s", response_result)

        return jsonify({
            "success": True,
            "message": "Road damage detection completed.",
            "result": response_result,
        }), 200

    except Exception:
        app.logger.exception("Road damage detection failed")

        return jsonify({
            "success": False,
            "error": "Road damage detection failed. Check AI service logs.",
        }), 500


@app.route("/results/<path:filename>", methods=["GET"])
def get_result_image(filename):
    return send_from_directory(str(RESULT_FOLDER), filename)


@app.errorhandler(413)
def file_too_large(_error):
    return jsonify({
        "success": False,
        "error": "Image size must be less than 5 MB.",
    }), 413


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5001))
    app.run(host="0.0.0.0", port=port, debug=False)
