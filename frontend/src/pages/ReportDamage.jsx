import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import "../styles/reportDamage.css";
import {
  FaArrowLeft,
  FaCamera,
  FaCheckCircle,
  FaCloudUploadAlt,
  FaExclamationCircle,
  FaMapMarkerAlt,
  FaShieldAlt,
  FaTrash,
  FaUpload,
  FaCrosshairs,
  FaExternalLinkAlt,
} from "react-icons/fa";

import { API_ROOT, AI_BASE_URL } from "../config/api";
import {
  saveDraft,
  getDraft,
  deleteDraft,
} from "../utils/offlineDrafts";

const API_URL = API_ROOT;
const AI_URL = AI_BASE_URL;
const VALID_SEVERITIES = ["Low", "Medium", "High", "Critical"];

const DAMAGE_TYPES = [
  { value: "pothole", label: "Pothole" },
  { value: "crack", label: "Road crack" },
  { value: "waterlogging", label: "Waterlogging" },
];

function ReportDamage() {
  const navigate = useNavigate();

  const [damageType, setDamageType] = useState("");
  const [image, setImage] = useState(null);
  const [imagePreview, setImagePreview] = useState("");
  const [location, setLocation] = useState("");
  const [coordinates, setCoordinates] = useState(null);
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState("");
  const [aiResult, setAiResult] = useState(null);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [aiError, setAiError] = useState("");
  const [locationLoading, setLocationLoading] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [draftSaved, setDraftSaved] = useState(false);
  const [restoringDraft, setRestoringDraft] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftMessage, setDraftMessage] = useState("");
  const draftTimerRef = useRef(null);

  // Restore a locally saved report when the citizen opens this page.
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    const restore = async () => {
      setRestoringDraft(true);

      try {
        const draft = await getDraft();

        if (draft) {
          setDamageType(draft.damageType || "");
          setLocation(draft.location || "");
          setCoordinates(draft.coordinates || null);
          setDescription(draft.description || "");

          if (draft.image) {
            const restoredImage =
              draft.image instanceof File
                ? draft.image
                : new File(
                    [draft.image],
                    draft.imageName || "road-damage-image",
                    { type: draft.imageType || draft.image.type || "image/jpeg" }
                  );

            setImage(restoredImage);
          }

          // AI results are deliberately not trusted after a page reload.
          // The citizen must run the AI assessment again before submission.
          setAiResult(null);
          setSeverity("");
          setDraftSaved(true);
          setDraftMessage(
            "A saved draft was restored. Please review it and run AI assessment again."
          );
        }
      } catch (draftError) {
        console.error("Could not restore offline draft:", draftError);
        setDraftMessage("Unable to restore the saved draft on this device.");
      } finally {
        setRestoringDraft(false);
        setDraftReady(true);
      }
    };

    restore();

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);

      if (draftTimerRef.current) {
        window.clearTimeout(draftTimerRef.current);
      }
    };
  }, []);

  const handleSaveDraft = async () => {
    const hasContent =
      Boolean(damageType) ||
      Boolean(image) ||
      Boolean(location.trim()) ||
      Boolean(coordinates) ||
      Boolean(description.trim());

    if (!hasContent) {
      setError("Add some report details before saving a draft.");
      return;
    }

    try {
      await saveDraft({
        damageType,
        image,
        imageName: image?.name || "",
        imageType: image?.type || "",
        location,
        coordinates,
        description,
        // Store the AI response for reference only. It must be rerun
        // after restoring the draft before a complaint can be submitted.
      });

      setDraftSaved(true);
      setDraftMessage(
        "Draft saved on this device. It has not been submitted to the authorities."
      );
      setError("");
    } catch (draftError) {
      console.error("Could not save offline draft:", draftError);
      setError(
        "Could not save the draft. Your browser storage may be unavailable or full."
      );
    }
  };

  // Automatically save meaningful form changes to IndexedDB.
  useEffect(() => {
    if (!draftReady || restoringDraft || submitting || success) return undefined;

    const hasContent =
      Boolean(damageType) ||
      Boolean(image) ||
      Boolean(location.trim()) ||
      Boolean(coordinates) ||
      Boolean(description.trim());

    if (!hasContent) return undefined;

    draftTimerRef.current = window.setTimeout(async () => {
      try {
        await saveDraft({
          damageType,
          image,
          imageName: image?.name || "",
          imageType: image?.type || "",
          location,
          coordinates,
          description,
        });
        setDraftSaved(true);
        setDraftMessage(
          "Your report is saved on this device as a draft, not submitted."
        );
      } catch (draftError) {
        console.error("Automatic draft saving failed:", draftError);
        setDraftMessage("Automatic draft saving failed. Please save manually.");
      }
    }, 500);

    return () => {
      if (draftTimerRef.current) {
        window.clearTimeout(draftTimerRef.current);
      }
    };
  }, [
    draftReady,
    restoringDraft,
    submitting,
    success,
    damageType,
    image,
    location,
    coordinates,
    description,
  ]);

  useEffect(() => {
    if (!image) {
      setImagePreview("");
      return undefined;
    }

    const url = URL.createObjectURL(image);
    setImagePreview(url);

    return () => URL.revokeObjectURL(url);
  }, [image]);

  const resetAI = () => {
    setAiResult(null);
    setSeverity("");
    setAiError("");
  };

  const handleImageChange = (event) => {
    const selected = event.target.files?.[0];

    setError("");
    setSuccess("");
    resetAI();

    if (!selected) return;

    if (!["image/jpeg", "image/png"].includes(selected.type)) {
      setError("Choose a JPG, JPEG, or PNG image.");
      event.target.value = "";
      setImage(null);
      return;
    }

    if (selected.size > 5 * 1024 * 1024) {
      setError("The image must be smaller than 5 MB.");
      event.target.value = "";
      setImage(null);
      return;
    }

    setImage(selected);
  };

  const removeImage = () => {
    setImage(null);
    resetAI();

    ["roadImageCamera", "roadImageGallery"].forEach((id) => {
      const input = document.getElementById(id);
      if (input) input.value = "";
    });
  };

  const getLocation = () => {
    setError("");
    setSuccess("");

    if (!navigator.geolocation) {
      setError("Your browser does not support location detection.");
      return;
    }

    if (!window.isSecureContext) {
      setError(
        "GPS requires a secure connection. Open the application through localhost or HTTPS."
      );
      return;
    }

    setLocationLoading(true);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;

        setCoordinates({ latitude, longitude });

        const gpsText = `Latitude: ${latitude.toFixed(6)}, Longitude: ${longitude.toFixed(6)}`;

        setLocation((previous) => {
          if (
            previous.trim() &&
            !previous.trim().startsWith("Latitude:")
          ) {
            return previous;
          }

          return gpsText;
        });

        setLocationLoading(false);
      },
      (err) => {
        const messages = {
          1: "Location permission was denied. Allow location access in your browser settings.",
          2: "Your location could not be determined. Check your device location settings.",
          3: "Location request timed out. Please try again.",
        };

        setError(messages[err.code] || "Unable to detect your location.");
        setLocationLoading(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      }
    );
  };

  const getComplaintTitle = () => {
    const selected = DAMAGE_TYPES.find(
      (item) => item.value === damageType
    );

    return selected ? selected.label : "Road Damage";
  };

  const handleDetectDamage = async () => {
    setError("");
    setSuccess("");
    setAiError("");
    resetAI();

    if (!image) {
      setAiError("Upload a road image before running AI detection.");
      return;
    }

    setDetecting(true);

    try {
      const body = new FormData();
      body.append("image", image);

      const response = await fetch(`${AI_URL}/detect`, {
        method: "POST",
        body,
      });

      let data;

      try {
        data = await response.json();
      } catch {
        throw new Error("The AI service returned an invalid response.");
      }

      if (!response.ok || !data.success || !data.result) {
        throw new Error(
          data.error ||
            data.message ||
            "AI detection could not be completed."
        );
      }

      const result = data.result;

      if (
        typeof result.damage_detected !== "boolean" ||
        !Array.isArray(result.detections) ||
        !Number.isInteger(result.total_detections)
      ) {
        throw new Error("The AI service returned an unexpected response.");
      }

      setAiResult(result);

      if (!result.damage_detected || result.total_detections <= 0) {
        setAiError("No road damage was detected. Try a clearer image.");
        return;
      }

      const detectedSeverity = VALID_SEVERITIES.find(
        (value) =>
          value.toLowerCase() ===
          String(result.estimated_severity || "").trim().toLowerCase()
      );

      if (!detectedSeverity) {
        setAiError(
          "Damage was detected, but a valid severity was not returned."
        );
        return;
      }

      setSeverity(detectedSeverity);
    } catch (err) {
      console.error("AI detection failed:", err);

      setAiError(
        err.message ||
          "Could not connect to the AI service. Check that it is running on port 5001."
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    const token = localStorage.getItem("token");

    if (!token) {
      navigate("/login");
      return;
    }

    if (!damageType) {
      setError("Please select the type of road damage.");
      return;
    }

    if (!image) {
      setError("Please upload a road damage image.");
      return;
    }

    if (
      !aiResult ||
      !aiResult.damage_detected ||
      !VALID_SEVERITIES.includes(severity)
    ) {
      setError("Please complete a successful AI damage detection first.");
      return;
    }

    if (!coordinates) {
      setError("Please capture the GPS location before submitting.");
      return;
    }

    if (!description.trim()) {
      setError("Please describe the road damage.");
      return;
    }

    setSubmitting(true);

    try {
      const body = new FormData();

      body.append("title", getComplaintTitle());
      body.append("description", description.trim());
      body.append("damageType", damageType);
      body.append("severity", severity);
      body.append("latitude", String(coordinates.latitude));
      body.append("longitude", String(coordinates.longitude));
      body.append("location", location);
      body.append("image", image);
      body.append("aiDetection", JSON.stringify(aiResult));

      const response = await fetch(`${API_URL}/complaints`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body,
      });

      let data;

      try {
        data = await response.json();
      } catch {
        throw new Error("The server returned an invalid response.");
      }

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          localStorage.removeItem("token");
          localStorage.removeItem("user");
          navigate("/login");
          return;
        }

        throw new Error(data.message || "Unable to submit the complaint.");
      }

      // Remove the local draft only after the backend confirms success.
      try {
        await deleteDraft();
        setDraftSaved(false);
        setDraftMessage("");
      } catch (draftCleanupError) {
        // The server has already accepted the complaint. A local cleanup
        // problem must not make the citizen think submission failed.
        console.error("Complaint submitted, but local draft cleanup failed:", draftCleanupError);
      }

      setSuccess("Your road damage report was submitted successfully.");

      window.setTimeout(() => {
        navigate("/complaints");
      }, 1200);
    } catch (err) {
      console.error("Complaint submission failed:", err);
      setError(
        err.message || "Unable to submit your report. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const mapUrl = coordinates
    ? `https://www.google.com/maps?q=${coordinates.latitude},${coordinates.longitude}`
    : null;

  const checklist = [
    { label: "Upload a clear road photo", done: Boolean(image) },
    {
      label: "Complete AI assessment",
      done: Boolean(
        aiResult?.damage_detected && VALID_SEVERITIES.includes(severity)
      ),
    },
    { label: "Capture GPS location", done: Boolean(coordinates) },
    { label: "Add a description", done: Boolean(description.trim()) },
  ];

  const canSubmit =
    Boolean(damageType) &&
    Boolean(image) &&
    Boolean(coordinates) &&
    Boolean(description.trim()) &&
    Boolean(aiResult?.damage_detected) &&
    VALID_SEVERITIES.includes(severity);

  // Build the annotated image URL returned by the AI service.
  const annotatedImageUrl = aiResult?.annotated_image
    ? /^https?:\/\//i.test(aiResult.annotated_image)
      ? aiResult.annotated_image
      : `${AI_URL}${
          aiResult.annotated_image.startsWith("/") ? "" : "/"
        }${aiResult.annotated_image}`
    : "";

  return (
    <>
      <Navbar />

      <main className="rd-page">
        <div className="rd-shell">
          <button
            type="button"
            className="rd-back"
            onClick={() => navigate(-1)}
          >
            <FaArrowLeft /> Back
          </button>

          <header className="rd-header">
            <div className="rd-header-icon">
              <FaMapMarkerAlt />
            </div>

            <div className="rd-header-copy">
              <p className="rd-eyebrow">
                TRACK MY STREET / CITIZEN PORTAL
              </p>
              <h1>Report road damage</h1>
              <p className="rd-subtitle">
                Help make our streets safer. Report road issues with a photo,
                GPS location, and AI-assisted assessment.
              </p>
            </div>
          </header>

          {!isOnline && (
            <div className="rd-alert rd-alert-error" role="status">
              <FaExclamationCircle />
              <span>
                You are offline. Your report can be saved on this device, but
                AI assessment and final submission require an internet connection.
              </span>
            </div>
          )}

          {restoringDraft && (
            <div className="rd-alert" role="status">
              Restoring your saved report...
            </div>
          )}

          {draftMessage && (
            <div className="rd-alert rd-alert-success" role="status">
              <FaCheckCircle />
              <span>{draftMessage}</span>
            </div>
          )}

          {draftSaved && (
            <p className="rd-progress-label">
              <FaCheckCircle /> Local draft available on this device
            </p>
          )}

          <div className="rd-layout">
            <section className="rd-main-card">
              <div className="rd-card-heading">
                <div>
                  <h2>Report details</h2>
                  <p>Complete each step to submit your report.</p>
                </div>
                <span className="rd-required-note">
                  <span>*</span> Required
                </span>
              </div>

              {error && (
                <div className="rd-alert rd-alert-error" role="alert">
                  <FaExclamationCircle />
                  <span>{error}</span>
                </div>
              )}

              {success && (
                <div className="rd-alert rd-alert-success" role="status">
                  <FaCheckCircle />
                  <span>{success}</span>
                </div>
              )}

              <form onSubmit={handleSubmit}>
                <section className="rd-section">
                  <div className="rd-section-title">
                    <span className="rd-step">01</span>
                    <div>
                      <h3>Damage information</h3>
                      <p>What issue did you observe?</p>
                    </div>
                  </div>

                  <div className="rd-field">
                    <label htmlFor="damageType">
                      Type of damage <span>*</span>
                    </label>
                    <select
                      id="damageType"
                      value={damageType}
                      onChange={(event) => setDamageType(event.target.value)}
                      disabled={submitting}
                      required
                    >
                      <option value="">Select damage type</option>
                      {DAMAGE_TYPES.map((item) => (
                        <option key={item.value} value={item.value}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>

                <section className="rd-section">
                  <div className="rd-section-title">
                    <span className="rd-step">02</span>
                    <div>
                      <h3>Road photo and AI assessment</h3>
                      <p>
                        Upload a clear image. AI will analyze it for visible
                        road damage.
                      </p>
                    </div>
                  </div>

                  {!image ? (
                    <div className="rd-upload">
                      <div className="rd-upload-icon">
                        <FaCloudUploadAlt />
                      </div>
                      <h4>Upload a road damage photo</h4>
                      <p>
                        JPG or PNG, maximum 5 MB. Capture the damage from a
                        safe position.
                      </p>

                      <div className="rd-upload-actions">
                        <label
                          htmlFor="roadImageCamera"
                          className="rd-button rd-button-secondary"
                        >
                          <FaCamera /> Take photo
                        </label>
                        <label
                          htmlFor="roadImageGallery"
                          className="rd-button rd-button-primary"
                        >
                          <FaUpload /> Choose image
                        </label>
                      </div>

                      <input
                        id="roadImageCamera"
                        className="rd-hidden-input"
                        type="file"
                        accept="image/jpeg,image/png"
                        capture="environment"
                        onChange={handleImageChange}
                        disabled={submitting || detecting}
                      />

                      <input
                        id="roadImageGallery"
                        className="rd-hidden-input"
                        type="file"
                        accept="image/jpeg,image/png"
                        onChange={handleImageChange}
                        disabled={submitting || detecting}
                      />
                    </div>
                  ) : (
                    <div className="rd-image-card">
                      <div className="rd-image-preview">
                        <img
                          src={imagePreview}
                          alt="Preview of uploaded road damage"
                        />
                        <span className="rd-image-badge">
                          <FaCheckCircle /> Photo uploaded
                        </span>
                      </div>

                      <div className="rd-image-info">
                        <div>
                          <strong>{image.name}</strong>
                          <p>
                            {(image.size / 1024 / 1024).toFixed(2)} MB · Image
                            ready for analysis
                          </p>
                        </div>
                        <button
                          type="button"
                          className="rd-icon-button"
                          onClick={removeImage}
                          aria-label="Remove image"
                          title="Remove image"
                          disabled={submitting || detecting}
                        >
                          <FaTrash />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="rd-ai-panel">
                    <div className="rd-ai-heading">
                      <div className="rd-ai-symbol">
                        <FaShieldAlt />
                      </div>
                      <div>
                        <h4>AI damage assessment</h4>
                        <p>
                          Run the image analysis to detect damage and estimate
                          severity before submitting.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="rd-button rd-button-primary rd-ai-button"
                      onClick={handleDetectDamage}
                      disabled={!image || detecting || submitting || !isOnline}
                    >
                      {detecting ? (
                        <>
                          <span className="rd-spinner" />
                          Analyzing photo...
                        </>
                      ) : (
                        <>
                          <FaShieldAlt /> Analyze with AI
                        </>
                      )}
                    </button>

                    {aiError && (
                      <div className="rd-alert rd-alert-error" role="alert">
                        <FaExclamationCircle />
                        <span>{aiError}</span>
                      </div>
                    )}

                    {aiResult?.damage_detected &&
                      VALID_SEVERITIES.includes(severity) && (
                        <div className="rd-ai-result" role="status">
                          <div>
                            <span className="rd-result-label">
                              Estimated severity
                            </span>
                            <strong
                              className={`rd-severity rd-severity-${severity.toLowerCase()}`}
                            >
                              {severity}
                            </strong>
                          </div>

                          <div className="rd-result-count">
                            <span className="rd-result-label">
                              Detected objects
                            </span>
                            <strong>{aiResult.total_detections}</strong>
                          </div>

                          <span className="rd-ai-verified">
                            <FaCheckCircle /> Analysis complete
                          </span>
                        </div>
                      )}

                    {/* AI ANNOTATED IMAGE */}
                    {annotatedImageUrl && (
                      <div className="rd-annotated-image">
                        <h4>
                          <FaShieldAlt /> AI-annotated image
                        </h4>

                        <img
                          src={annotatedImageUrl}
                          alt="AI-detected road damage with bounding boxes and confidence scores"
                          onError={(event) => {
                            event.currentTarget.style.display = "none";
                            console.error(
                              "Could not load AI annotated image:",
                              annotatedImageUrl
                            );
                          }}
                          style={{
                            width: "100%",
                            maxWidth: "560px",
                            height: "auto",
                            display: "block",
                            margin: "16px auto",
                            borderRadius: "12px",
                            objectFit: "contain",
                          }}
                        />
                      </div>
                    )}
                  </div>
                </section>

                <section className="rd-section">
                  <div className="rd-section-title">
                    <span className="rd-step">03</span>
                    <div>
                      <h3>Road location</h3>
                      <p>
                        Capture your GPS coordinates and add a street or
                        landmark if known.
                      </p>
                    </div>
                  </div>

                  <div className="rd-location-box">
                    <div className="rd-location-symbol">
                      <FaMapMarkerAlt />
                    </div>

                    <div className="rd-location-content">
                      <strong>
                        {coordinates
                          ? "GPS location captured"
                          : "Location not captured yet"}
                      </strong>
                      <p>
                        {coordinates
                          ? `${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)}`
                          : "Allow browser location access to identify the affected road."}
                      </p>

                      {mapUrl && (
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rd-map-link"
                        >
                          Preview on Google Maps <FaExternalLinkAlt />
                        </a>
                      )}
                    </div>

                    <button
                      type="button"
                      className="rd-button rd-button-secondary rd-location-button"
                      onClick={getLocation}
                      disabled={locationLoading || submitting}
                    >
                      <FaCrosshairs />
                      {locationLoading
                        ? "Locating..."
                        : coordinates
                          ? "Refresh GPS"
                          : "Use my location"}
                    </button>
                  </div>

                  <div className="rd-field rd-location-manual">
                    <label htmlFor="location">
                      Street name or landmark{" "}
                      <span className="rd-optional">(optional)</span>
                    </label>
                    <input
                      id="location"
                      type="text"
                      value={location}
                      onChange={(event) => setLocation(event.target.value)}
                      placeholder="e.g. Near bus stand, Main Road"
                      disabled={submitting}
                    />
                    <small>
                      This helps authorities identify the road more easily.
                      GPS capture is still required.
                    </small>
                  </div>
                </section>

                <section className="rd-section rd-last-section">
                  <div className="rd-section-title">
                    <span className="rd-step">04</span>
                    <div>
                      <h3>Description</h3>
                      <p>
                        Share details that can help the inspection team.
                      </p>
                    </div>
                  </div>

                  <div className="rd-field">
                    <label htmlFor="description">
                      Describe the issue <span>*</span>
                    </label>
                    <textarea
                      id="description"
                      rows={4}
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      placeholder="Describe the damage, nearby landmarks, or any safety risk."
                      maxLength={1000}
                      disabled={submitting}
                      required
                    />
                    <small className="rd-character-count">
                      {description.length}/1000 characters
                    </small>
                  </div>
                </section>

                <div className="rd-form-footer">
                  <p>
                    <FaShieldAlt />
                    Submit accurate information. Take photos from a safe
                    position and never enter moving traffic.
                  </p>
                  <button
                    type="button"
                    className="rd-button rd-button-secondary"
                    onClick={handleSaveDraft}
                    disabled={submitting || detecting || restoringDraft}
                  >
                    Save draft on this device
                  </button>
                  <button
                    type="submit"
                    className="rd-button rd-button-submit"
                    disabled={submitting || detecting || !canSubmit || !isOnline}
                  >
                    {submitting
                      ? "Submitting report..."
                      : "Submit road damage report"}
                  </button>
                </div>
              </form>
            </section>

            <aside className="rd-sidebar">
              <div className="rd-sidebar-card">
                <div className="rd-sidebar-heading">
                  <span className="rd-sidebar-heading-icon">
                    <FaCheckCircle />
                  </span>
                  <div>
                    <h3>Submission checklist</h3>
                    <p>Complete all required steps.</p>
                  </div>
                </div>

                <ul className="rd-checklist">
                  {checklist.map((item) => (
                    <li
                      key={item.label}
                      className={item.done ? "is-complete" : ""}
                    >
                      <FaCheckCircle />
                      <span>{item.label}</span>
                    </li>
                  ))}
                </ul>

                <div className="rd-progress-track">
                  <div
                    className="rd-progress-fill"
                    style={{
                      width: `${
                        (checklist.filter((item) => item.done).length /
                          checklist.length) *
                        100
                      }%`,
                    }}
                  />
                </div>
                <p className="rd-progress-label">
                  {checklist.filter((item) => item.done).length} of{" "}
                  {checklist.length} steps completed
                </p>

                <div className="rd-sidebar-note">
                  <FaExclamationCircle />
                  <p>
                    For your safety, photograph road hazards from the pavement
                    or another safe location.
                  </p>
                </div>
              </div>

              <div className="rd-sidebar-card rd-help-card">
                <div className="rd-help-icon">
                  <FaMapMarkerAlt />
                </div>
                <h3>Make your report count</h3>
                <p>
                  Clear photos, accurate GPS coordinates, and useful
                  descriptions help authorities assess road hazards and
                  prioritize inspections.
                </p>
              </div>
            </aside>
          </div>
        </div>
      </main>
    </>
  );
}

export default ReportDamage;