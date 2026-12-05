
const mongoose = require("mongoose");
const fs = require("fs/promises");

const Complaint = require("../models/Complaint");
require("../models/Authority");

const ComplaintHistory = require("../models/ComplaintHistory");
const Notification = require("../models/Notification");

const { cloudinary } = require("../config/cloudinary");

const {
  uploadOriginalImage,
  uploadAnnotatedImage,
} = require("../utils/imageStorage");

// Resolve authenticated user's MongoDB ID.
const getUserId = (req) => req.user?._id || req.user?.id;

// Parse JSON values received through multipart/form-data.
const parseJSON = (value) => {
  if (!value) return null;

  if (typeof value === "object") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

// Validate and convert GPS coordinates.
const parseCoordinate = (value, min, max) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  const number = Number(value);

  if (
    !Number.isFinite(number) ||
    number < min ||
    number > max
  ) {
    return null;
  }

  return number;
};

// Save notification without undoing a successful main operation.
const createNotificationSafely = async (data) => {
  try {
    if (!data.user || !data.complaint) {
      console.warn(
        "Notification skipped: user or complaint ID is missing."
      );
      return;
    }

    await Notification.create(data);
  } catch (error) {
    console.error(
      "Could not save notification:",
      error.message
    );
  }
};

// Save complaint history without undoing a successful main operation.
const saveComplaintHistory = async ({
  complaint,
  previousStatus,
  newStatus,
  changedBy,
  remark,
}) => {
  try {
    await ComplaintHistory.create({
      complaint: complaint._id,
      previousStatus,
      newStatus,
      changedBy,
      remark,
    });
  } catch (error) {
    console.error(
      "Could not save complaint history:",
      error.message
    );
  }
};

// Delete temporary local upload safely.
const removeTemporaryFile = async (filePath) => {
  if (!filePath) return;

  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error(
        "Temporary file cleanup failed:",
        error.message
      );
    }
  }
};

// Remove Cloudinary assets if complaint creation fails.
const removeCloudinaryAssets = async (assets) => {
  for (const asset of assets) {
    try {
      await cloudinary.uploader.destroy(asset.public_id, {
        resource_type: "image",
      });
    } catch (error) {
      console.error(
        "Cloudinary cleanup failed:",
        error.message
      );
    }
  }
};

// ======================================================
// CREATE COMPLAINT
// ======================================================

const createComplaint = async (req, res) => {
  const uploadedAssets = [];
  let complaintCreated = false;

  try {
    const userId = getUserId(req);

    if (!userId || !mongoose.isValidObjectId(userId)) {
      return res.status(401).json({
        success: false,
        message: "Please log in to submit a complaint.",
      });
    }

    const {
      title,
      description,
      damageType,
      severity,
      location,
      latitude,
      longitude,
      aiDetection: aiDetectionInput,
    } = req.body;

    // Validate required complaint details.
    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof description !== "string" ||
      !description.trim() ||
      typeof damageType !== "string" ||
      !damageType.trim() ||
      typeof severity !== "string" ||
      !severity.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required complaint details.",
      });
    }

    // Image is mandatory.
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please upload a road damage image.",
      });
    }

    // GPS coordinates are currently required.
    const lat = parseCoordinate(latitude, -90, 90);
    const lng = parseCoordinate(longitude, -180, 180);

    if (lat === null || lng === null) {
      return res.status(400).json({
        success: false,
        message: "Valid GPS latitude and longitude are required.",
      });
    }

    // Validate AI detection response.
    const aiDetection = parseJSON(aiDetectionInput);

    if (
      !aiDetection ||
      typeof aiDetection !== "object" ||
      Array.isArray(aiDetection) ||
      aiDetection.damage_detected !== true
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid AI damage detection results are required.",
      });
    }

    // Validate severity.
    const validSeverities = [
      "Low",
      "Medium",
      "High",
      "Critical",
    ];

    const normalizedSeverity = validSeverities.find(
      (item) =>
        item.toLowerCase() === severity.trim().toLowerCase()
    );

    if (!normalizedSeverity) {
      return res.status(400).json({
        success: false,
        message: "Invalid damage severity.",
      });
    }

    // Validate AI annotated image path.
    if (
      typeof aiDetection.annotated_image !== "string" ||
      !aiDetection.annotated_image.startsWith("/results/")
    ) {
      return res.status(400).json({
        success: false,
        message: "AI annotated image is missing or invalid.",
      });
    }

    // Upload original image to Cloudinary.
    const originalUpload = await uploadOriginalImage(
      req.file.path
    );

    uploadedAssets.push(originalUpload);

    // Upload AI annotated image to Cloudinary.
    const annotatedUpload = await uploadAnnotatedImage(
      aiDetection.annotated_image
    );

    uploadedAssets.push(annotatedUpload);

    // Replace temporary AI image path with permanent URL.
    const updatedAiDetection = {
      ...aiDetection,
      annotated_image: annotatedUpload.secure_url,
    };

    // Save complaint in MongoDB.
    const complaint = await Complaint.create({
      user: userId,
      title: title.trim(),
      description: description.trim(),

      image: originalUpload.secure_url,

      damageType: damageType.trim(),
      severity: normalizedSeverity,
      status: "Pending",

      latitude: lat,
      longitude: lng,

      location:
        typeof location === "string" && location.trim()
          ? location.trim()
          : `Latitude: ${lat}, Longitude: ${lng}`,

      aiDetection: updatedAiDetection,

      // Admin will manually assign an active department.
      assignmentStatus: "pending_verification",
    });

    complaintCreated = true;

    // Save initial complaint history.
    await saveComplaintHistory({
      complaint,
      previousStatus: "Not Created",
      newStatus: "Pending",
      changedBy: userId,
      remark: "Complaint submitted",
    });

    // Notify citizen.
    await createNotificationSafely({
      user: userId,
      complaint: complaint._id,
      title: "Complaint Submitted",
      message:
        `Your complaint "${complaint.title}" was submitted successfully ` +
        "and is pending review.",
      type: "Complaint Created",
    });

    // Return saved complaint with department details if assigned.
    const savedComplaint = await Complaint.findById(complaint._id)
      .populate(
        "assignedAuthority",
        "name department email phone"
      );

    return res.status(201).json({
      success: true,
      message: "Complaint submitted successfully.",
      complaint: savedComplaint || complaint,
    });

  } catch (error) {
    console.error("Create complaint error:", error);

    // Remove uploaded Cloudinary assets if DB creation failed.
    if (!complaintCreated) {
      await removeCloudinaryAssets(uploadedAssets);
    }

    return res.status(500).json({
      success: false,
      message: "Failed to create complaint.",
      error:
        process.env.NODE_ENV === "development"
          ? error.message
          : undefined,
    });

  } finally {
    // Remove temporary uploaded file.
    await removeTemporaryFile(req.file?.path);
  }
};

// ======================================================
// GET LOGGED-IN CITIZEN'S COMPLAINTS
// ======================================================

const getComplaints = async (req, res) => {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    const complaints = await Complaint.find({
      user: userId,
    })
      .populate(
        "assignedAuthority",
        "name department email phone"
      )
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: complaints.length,
      complaints,
    });

  } catch (error) {
    console.error("Get complaints error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch complaints.",
    });
  }
};

// ======================================================
// GET ONE COMPLAINT
// ======================================================

const getComplaintById = async (req, res) => {
  try {
    const userId = getUserId(req);

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID.",
      });
    }

    const complaint = await Complaint.findById(req.params.id)
      .populate(
        "assignedAuthority",
        "name department email phone"
      );

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found.",
      });
    }

    const isOwner =
      String(complaint.user) === String(userId);

    const isAdmin = req.user?.role === "admin";

    // Only the complaint owner or admin can view it.
    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view this complaint.",
      });
    }

    return res.status(200).json({
      success: true,
      complaint,
    });

  } catch (error) {
    console.error("Get complaint by ID error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch complaint.",
    });
  }
};

// ======================================================
// GET ALL COMPLAINTS FOR ADMIN DASHBOARD
// ======================================================

const getAdminComplaints = async (req, res) => {
  try {
    const complaints = await Complaint.find()
      .populate("user", "name email")
      .populate(
        "assignedAuthority",
        "name department email phone"
      )
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: complaints.length,
      complaints,
    });

  } catch (error) {
    console.error("Get admin complaints error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch admin complaints.",
    });
  }
};

// ======================================================
// UPDATE COMPLAINT STATUS
// ======================================================

const updateComplaintStatus = async (req, res) => {
  try {
    const userId = getUserId(req);

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID.",
      });
    }

    const { status, remark } = req.body;

    const allowedStatuses = [
      "Pending",
      "In Progress",
      "Resolved",
      "Rejected",
    ];

    const normalizedStatus = allowedStatuses.find(
      (item) =>
        item.toLowerCase() ===
        String(status || "").trim().toLowerCase()
    );

    if (!normalizedStatus) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint status.",
      });
    }

    const complaint = await Complaint.findById(req.params.id);

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found.",
      });
    }

    const previousStatus = complaint.status;

    if (previousStatus === normalizedStatus) {
      return res.status(200).json({
        success: true,
        message: "Complaint status is unchanged.",
        complaint,
      });
    }

    complaint.status = normalizedStatus;
    await complaint.save();

    // Save status history.
    await saveComplaintHistory({
      complaint,
      previousStatus,
      newStatus: normalizedStatus,
      changedBy: userId,
      remark:
        typeof remark === "string" && remark.trim()
          ? remark.trim()
          : `Status changed from ${previousStatus} to ${normalizedStatus}`,
    });

    // Notify citizen about status change.
    await createNotificationSafely({
      user: complaint.user,
      complaint: complaint._id,
      title:
        normalizedStatus === "Resolved"
          ? "Complaint Resolved"
          : "Complaint Status Updated",
      message:
        `The status of your complaint "${complaint.title}" ` +
        `changed from "${previousStatus}" to "${normalizedStatus}".`,
      type:
        normalizedStatus === "Resolved"
          ? "Complaint Resolved"
          : "Status Updated",
    });

    return res.status(200).json({
      success: true,
      message: "Complaint status updated successfully.",
      complaint,
    });

  } catch (error) {
    console.error("Update complaint status error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update complaint status.",
    });
  }
};

// ======================================================
// GET COMPLAINT HISTORY
// ======================================================

const getComplaintHistory = async (req, res) => {
  try {
    const userId = getUserId(req);

    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID.",
      });
    }

    const complaint = await Complaint.findById(req.params.id);

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found.",
      });
    }

    const isOwner =
      String(complaint.user) === String(userId);

    const isAdmin = req.user?.role === "admin";

    // Only complaint owner or admin can view history.
    if (!isOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view this history.",
      });
    }

    const history = await ComplaintHistory.find({
      complaint: complaint._id,
    })
      .populate("changedBy", "name email role")
      .sort({ createdAt: 1 });

    return res.status(200).json({
      success: true,
      count: history.length,
      history,
    });

  } catch (error) {
    console.error("Get complaint history error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch complaint history.",
    });
  }
};

// ======================================================
// EXPORT CONTROLLERS
// ======================================================

module.exports = {
  createComplaint,
  getComplaints,
  getComplaintById,
  getAdminComplaints,
  updateComplaintStatus,
  getComplaintHistory,
};
