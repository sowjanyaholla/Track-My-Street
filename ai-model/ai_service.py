
from pathlib import Path
import uuid
import gc

import cv2
import numpy as np
import onnxruntime as ort


# =========================================================
# 1. PATH CONFIGURATION
# =========================================================

BASE_DIR = Path(__file__).resolve().parent

MODEL_PATH = BASE_DIR / "models" / "best_backup.onnx"

OUTPUT_DIR = BASE_DIR / "uploads" / "results"


# =========================================================
# 2. DETECTION CONFIGURATION
# =========================================================

IMAGE_SIZE = 640

CONFIDENCE_THRESHOLD = 0.20
NMS_IOU_THRESHOLD = 0.55

MAX_IMAGE_DIMENSION = 1280
MAX_DETECTIONS = 30

SUPPORTED_CLASS_IDS = {0}

CLASS_NAMES = {
    0: "pothole"
}


# =========================================================
# 3. ONNX SESSION
# =========================================================

session = None


def load_model():

    global session

    if session is not None:
        return session

    if not MODEL_PATH.is_file():
        raise FileNotFoundError(
            f"ONNX model not found: {MODEL_PATH}"
        )

    print("Loading ONNX model:", MODEL_PATH.name)

    options = ort.SessionOptions()

    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    options.graph_optimization_level = (
        ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
    )

    session = ort.InferenceSession(
        str(MODEL_PATH),
        sess_options=options,
        providers=["CPUExecutionProvider"]
    )

    print("ONNX model loaded successfully.")

    return session


# =========================================================
# 4. IMAGE LOADING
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
# 5. LETTERBOX PREPROCESSING
# =========================================================

def preprocess_image(image):

    height, width = image.shape[:2]

    scale = min(
        IMAGE_SIZE / width,
        IMAGE_SIZE / height
    )

    new_width = int(round(width * scale))
    new_height = int(round(height * scale))

    resized = cv2.resize(
        image,
        (new_width, new_height),
        interpolation=cv2.INTER_LINEAR
    )

    pad_x = (IMAGE_SIZE - new_width) / 2
    pad_y = (IMAGE_SIZE - new_height) / 2

    left = int(round(pad_x - 0.1))
    right = int(round(pad_x + 0.1))
    top = int(round(pad_y - 0.1))
    bottom = int(round(pad_y + 0.1))

    padded = cv2.copyMakeBorder(
        resized,
        top,
        bottom,
        left,
        right,
        cv2.BORDER_CONSTANT,
        value=(114, 114, 114)
    )

    rgb = cv2.cvtColor(
        padded,
        cv2.COLOR_BGR2RGB
    )

    tensor = rgb.astype(np.float32) / 255.0

    tensor = np.transpose(
        tensor,
        (2, 0, 1)
    )

    tensor = np.expand_dims(
        tensor,
        axis=0
    )

    return tensor, scale, left, top


# =========================================================
# 6. SEVERITY ESTIMATION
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

        box_area = (
            max(0, detection["x2"] - detection["x1"])
            * max(0, detection["y2"] - detection["y1"])
        )

        total_damage_area += box_area

    damage_percentage = (
        total_damage_area / image_area
    ) * 100

    if damage_percentage < 2:
        return "Low"

    elif damage_percentage < 5:
        return "Medium"

    elif damage_percentage < 10:
        return "High"

    return "Critical"


# =========================================================
# 7. DRAW DETECTIONS
# =========================================================

def draw_detections(image, detections):

    annotated = image.copy()

    for detection in detections:

        x1 = detection["x1"]
        y1 = detection["y1"]
        x2 = detection["x2"]
        y2 = detection["y2"]

        label = (
            f"{detection['class_name']}: "
            f"{detection['confidence'] * 100:.1f}%"
        )

        cv2.rectangle(
            annotated,
            (x1, y1),
            (x2, y2),
            (0, 255, 0),
            2
        )

        cv2.putText(
            annotated,
            label,
            (x1, max(y1 - 10, 20)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.6,
            (0, 255, 0),
            2,
            cv2.LINE_AA
        )

    return annotated


# =========================================================
# 8. YOLO ONNX OUTPUT PROCESSING
# =========================================================

def process_predictions(
    output,
    image_width,
    image_height,
    scale,
    pad_x,
    pad_y
):

    predictions = np.asarray(output)

    # Expected standard YOLO detection output:
    # [1, 5, 8400] or [1, 8400, 5]
    if predictions.ndim == 3:
        predictions = predictions[0]

    if predictions.ndim != 2:
        raise ValueError(
            f"Unexpected ONNX output shape: {predictions.shape}"
        )

    if (
        predictions.shape[0] <= 256
        and predictions.shape[1] > predictions.shape[0]
    ):
        predictions = predictions.T

    if predictions.shape[1] < 5:
        raise ValueError(
            f"Unexpected prediction columns: {predictions.shape}"
        )

    boxes = []
    confidences = []
    class_ids = []

    for prediction in predictions:

        scores = prediction[4:]

        class_id = int(np.argmax(scores))
        confidence = float(scores[class_id])

        if class_id not in SUPPORTED_CLASS_IDS:
            continue

        if confidence < CONFIDENCE_THRESHOLD:
            continue

        center_x, center_y, box_width, box_height = (
            prediction[:4]
        )

        x1 = (
            center_x - box_width / 2 - pad_x
        ) / scale

        y1 = (
            center_y - box_height / 2 - pad_y
        ) / scale

        x2 = (
            center_x + box_width / 2 - pad_x
        ) / scale

        y2 = (
            center_y + box_height / 2 - pad_y
        ) / scale

        x1 = int(np.clip(x1, 0, image_width - 1))
        y1 = int(np.clip(y1, 0, image_height - 1))
        x2 = int(np.clip(x2, 0, image_width - 1))
        y2 = int(np.clip(y2, 0, image_height - 1))

        if x2 <= x1 or y2 <= y1:
            continue

        boxes.append([
            x1,
            y1,
            x2 - x1,
            y2 - y1
        ])

        confidences.append(confidence)
        class_ids.append(class_id)

    if not boxes:
        return []

    indices = cv2.dnn.NMSBoxes(
        boxes,
        confidences,
        CONFIDENCE_THRESHOLD,
        NMS_IOU_THRESHOLD
    )

    if len(indices) == 0:
        return []

    indices = np.asarray(indices).flatten()

    detections = []

    for index in indices[:MAX_DETECTIONS]:

        x, y, width, height = boxes[index]

        detections.append({

            "class_id": class_ids[index],

            "class_name": CLASS_NAMES[class_ids[index]],

            "confidence": round(
                confidences[index],
                4
            ),

            "x1": x,
            "y1": y,
            "x2": x + width,
            "y2": y + height,

            "bbox": [
                x,
                y,
                x + width,
                y + height
            ]
        })

    detections.sort(
        key=lambda item: item["confidence"],
        reverse=True
    )

    return detections


# =========================================================
# 9. MAIN DETECTION FUNCTION
# =========================================================

def detect_potholes(image_path, output_dir=None):

    if output_dir is None:
        output_dir = OUTPUT_DIR

    output_dir = Path(output_dir)

    output_dir.mkdir(
        parents=True,
        exist_ok=True
    )

    image = load_image(image_path)

    image_height, image_width = image.shape[:2]

    print(
        f"Processing image: "
        f"{image_width}x{image_height}"
    )

    model_session = load_model()

    input_tensor, scale, pad_x, pad_y = (
        preprocess_image(image)
    )

    input_name = model_session.get_inputs()[0].name

    outputs = model_session.run(
        None,
        {input_name: input_tensor}
    )

    detections = process_predictions(
        outputs[0],
        image_width,
        image_height,
        scale,
        pad_x,
        pad_y
    )

    del outputs
    del input_tensor

    gc.collect()

    estimated_severity = estimate_severity(
        detections,
        image_width,
        image_height
    )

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

    print("DETECTION COMPLETED")
    print("Total detections:", len(detections))
    print("Estimated severity:", estimated_severity)

    return {

        "damage_detected": len(detections) > 0,

        "total_detections": len(detections),

        "detections": detections,

        "estimated_severity": estimated_severity,

        "annotated_image": output_filename
    }
