
from pathlib import Path
import gc
import uuid

import cv2
import torch
from ultralytics import YOLO


# =========================================================
# 1. PATH CONFIGURATION
# =========================================================

BASE_DIR = Path(__file__).resolve().parent

MODEL_PATH = BASE_DIR / "models" / "best_backup.pt"

OUTPUT_DIR = BASE_DIR / "uploads" / "results"


# =========================================================
# 2. DETECTION CONFIGURATION
# =========================================================

CONFIDENCE_THRESHOLD = 0.20
NMS_IOU_THRESHOLD = 0.55

# Optimized for CPU inference on Render Free
IMAGE_SIZE = 640

# Avoid processing unnecessarily large images
MAX_IMAGE_DIMENSION = 1280

MAX_DETECTIONS = 30

# Preserve your currently supported model class
SUPPORTED_CLASS_IDS = {0}

CLASS_NAMES = {
    0: "pothole"
}


# =========================================================
# 3. CPU CONFIGURATION
# =========================================================

torch.set_num_threads(1)

try:
    torch.set_num_interop_threads(1)
except RuntimeError:
    pass


# =========================================================
# 4. LOAD MODEL ONCE AT STARTUP
# =========================================================

if not MODEL_PATH.is_file():
    raise FileNotFoundError(
        f"Model file not found: {MODEL_PATH}"
    )

print(f"Loading AI model: {MODEL_PATH.name}")

model = YOLO(str(MODEL_PATH))

print("AI model loaded successfully.")
print("Checkpoint classes:", model.names)
print("Supported classes:", CLASS_NAMES)
print("Inference size:", IMAGE_SIZE)
print("Confidence threshold:", CONFIDENCE_THRESHOLD)
print("Device: CPU")


# =========================================================
# 5. CLASS NAME
# =========================================================

def get_class_name(class_id):

    return CLASS_NAMES.get(
        int(class_id),
        "unknown"
    )


# =========================================================
# 6. IMAGE LOADING AND RESIZING
# =========================================================

def load_image(image_path):

    image_path = Path(image_path)

    if not image_path.is_file():
        raise FileNotFoundError(
            f"Image not found: {image_path}"
        )

    image = cv2.imread(str(image_path))

    if image is None:
        raise ValueError(
            "Unable to read uploaded image."
        )

    height, width = image.shape[:2]

    largest_dimension = max(height, width)

    # Resize only when image exceeds the configured limit
    if largest_dimension > MAX_IMAGE_DIMENSION:

        scale = MAX_IMAGE_DIMENSION / largest_dimension

        new_width = max(1, int(width * scale))
        new_height = max(1, int(height * scale))

        image = cv2.resize(
            image,
            (new_width, new_height),
            interpolation=cv2.INTER_AREA
        )

    return image


# =========================================================
# 7. SEVERITY ESTIMATION
# =========================================================

def estimate_severity(
    detections,
    image_width,
    image_height
):

    if not detections:
        return "Low"

    image_area = image_width * image_height

    if image_area <= 0:
        return "Low"

    total_damage_area = 0

    for detection in detections:

        x1 = detection["x1"]
        y1 = detection["y1"]
        x2 = detection["x2"]
        y2 = detection["y2"]

        box_area = (
            max(0, x2 - x1)
            * max(0, y2 - y1)
        )

        total_damage_area += box_area

    damage_percentage = (
        total_damage_area / image_area
    ) * 100

    # Preliminary image-area estimate only.
    # Detection confidence is NOT damage severity.
    # This is not a physically calibrated road safety assessment.

    if damage_percentage < 2:
        return "Low"

    elif damage_percentage < 5:
        return "Medium"

    elif damage_percentage < 10:
        return "High"

    return "Critical"


# =========================================================
# 8. DRAW DETECTION BOXES
# =========================================================

def draw_detections(image, detections):

    annotated = image.copy()

    for detection in detections:

        x1 = detection["x1"]
        y1 = detection["y1"]
        x2 = detection["x2"]
        y2 = detection["y2"]

        class_name = detection["class_name"]
        confidence = detection["confidence"]

        label = (
            f"{class_name}: "
            f"{confidence * 100:.1f}%"
        )

        cv2.rectangle(
            annotated,
            (x1, y1),
            (x2, y2),
            (0, 255, 0),
            2
        )

        text_y = max(y1 - 10, 20)

        cv2.putText(
            annotated,
            label,
            (x1, text_y),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            (0, 255, 0),
            2,
            cv2.LINE_AA
        )

    return annotated


# =========================================================
# 9. MAIN DETECTION FUNCTION
# =========================================================

def detect_potholes(image_path, output_dir=None):

    image_path = Path(image_path)

    if output_dir is None:
        output_dir = OUTPUT_DIR

    output_dir = Path(output_dir)

    output_dir.mkdir(
        parents=True,
        exist_ok=True
    )

    # -----------------------------------------------------
    # STEP 1: READ IMAGE
    # -----------------------------------------------------

    image = load_image(image_path)

    image_height, image_width = image.shape[:2]

    print(
        f"Processing image: "
        f"{image_width}x{image_height}"
    )

    # -----------------------------------------------------
    # STEP 2: YOLO INFERENCE
    # -----------------------------------------------------

    results = model.predict(
        source=image,
        imgsz=IMAGE_SIZE,
        device="cpu",
        half=False,
        conf=CONFIDENCE_THRESHOLD,
        iou=NMS_IOU_THRESHOLD,
        max_det=MAX_DETECTIONS,
        augment=False,
        verbose=False,
        save=False,
        stream=False
    )

    detections = []

    try:

        for result in results:

            if result.boxes is None:
                continue

            for box in result.boxes:

                class_id = int(
                    box.cls[0].item()
                )

                if class_id not in SUPPORTED_CLASS_IDS:
                    continue

                class_name = get_class_name(class_id)

                confidence = float(
                    box.conf[0].item()
                )

                coordinates = box.xyxy[0].tolist()

                x1, y1, x2, y2 = [
                    int(round(value))
                    for value in coordinates
                ]

                x1 = max(
                    0,
                    min(x1, image_width - 1)
                )

                y1 = max(
                    0,
                    min(y1, image_height - 1)
                )

                x2 = max(
                    0,
                    min(x2, image_width - 1)
                )

                y2 = max(
                    0,
                    min(y2, image_height - 1)
                )

                if x2 <= x1 or y2 <= y1:
                    continue

                detections.append({

                    "class_id": class_id,

                    "class_name": class_name,

                    "confidence": round(
                        confidence,
                        4
                    ),

                    "x1": x1,
                    "y1": y1,
                    "x2": x2,
                    "y2": y2,

                    "bbox": [
                        x1,
                        y1,
                        x2,
                        y2
                    ]
                })

    finally:

        del results
        gc.collect()

    # -----------------------------------------------------
    # STEP 3: SORT DETECTIONS
    # -----------------------------------------------------

    detections.sort(
        key=lambda item: item["confidence"],
        reverse=True
    )

    # -----------------------------------------------------
    # STEP 4: ESTIMATE SEVERITY
    # -----------------------------------------------------

    estimated_severity = estimate_severity(
        detections,
        image_width,
        image_height
    )

    # -----------------------------------------------------
    # STEP 5: GENERATE ANNOTATED IMAGE
    # -----------------------------------------------------

    annotated_image = draw_detections(
        image,
        detections
    )

    output_filename = (
        f"detected_{uuid.uuid4().hex}.jpg"
    )

    output_path = output_dir / output_filename

    saved = cv2.imwrite(
        str(output_path),
        annotated_image,
        [cv2.IMWRITE_JPEG_QUALITY, 85]
    )

    if not saved:
        raise OSError(
            "Unable to save annotated image."
        )

    del annotated_image
    del image

    gc.collect()

    # -----------------------------------------------------
    # STEP 6: LOG RESULTS
    # -----------------------------------------------------

    print("\nDETECTION COMPLETED")

    print(
        "Total detections:",
        len(detections)
    )

    print(
        "Estimated severity:",
        estimated_severity
    )

    for index, detection in enumerate(
        detections,
        1
    ):

        print(
            f"{index}. {detection['class_name']} "
            f"({detection['confidence'] * 100:.2f}%)"
        )

    # -----------------------------------------------------
    # STEP 7: RETURN API RESULT
    # -----------------------------------------------------

    return {

        "damage_detected": len(detections) > 0,

        "total_detections": len(detections),

        "detections": detections,

        "estimated_severity": estimated_severity,

        "annotated_image": output_filename
    }
