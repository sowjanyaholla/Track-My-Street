
import { useEffect, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";
import { FiDownload, FiRefreshCw, FiX } from "react-icons/fi";
import "../styles/pwa.css";

function PWAInstallPrompt() {
  const [installEvent, setInstallEvent] = useState(null);
  const [showInstall, setShowInstall] = useState(false);
  const [message, setMessage] = useState("");

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW();

  useEffect(() => {
    const handleInstallPrompt = (event) => {
      event.preventDefault();
      setInstallEvent(event);
      setShowInstall(true);
    };

    const handleInstalled = () => {
      setShowInstall(false);
      setInstallEvent(null);
      setMessage("Track My Street installed successfully!");
    };

    window.addEventListener(
      "beforeinstallprompt",
      handleInstallPrompt
    );

    window.addEventListener(
      "appinstalled",
      handleInstalled
    );

    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleInstallPrompt
      );

      window.removeEventListener(
        "appinstalled",
        handleInstalled
      );
    };
  }, []);

  useEffect(() => {
    if (offlineReady) {
      setMessage("Track My Street is ready for offline access.");
    }
  }, [offlineReady]);

  const handleInstall = async () => {
    if (!installEvent) return;

    await installEvent.prompt();
    const result = await installEvent.userChoice;

    if (result.outcome === "accepted") {
      setShowInstall(false);
    }

    setInstallEvent(null);
  };

  if (!needRefresh && !showInstall && !message) {
    return null;
  }

  return (
    <div className="pwa-notification-container">
      {needRefresh && (
        <div className="pwa-notification">
          <div>
            <strong>Update Available</strong>
            <p>A new version of Track My Street is ready.</p>
          </div>

          <button
            className="pwa-action-button"
            onClick={() => updateServiceWorker(true)}
          >
            <FiRefreshCw /> Update
          </button>
        </div>
      )}

      {showInstall && (
        <div className="pwa-notification">
          <div>
            <strong>Install Track My Street</strong>
            <p>Install the app for a better mobile experience.</p>
          </div>

          <button
            className="pwa-action-button"
            onClick={handleInstall}
          >
            <FiDownload /> Install
          </button>

          <button
            className="pwa-close-button"
            onClick={() => setShowInstall(false)}
            aria-label="Dismiss install prompt"
          >
            <FiX />
          </button>
        </div>
      )}

      {message && (
        <div className="pwa-notification">
          <p>{message}</p>

          <button
            className="pwa-close-button"
            onClick={() => setMessage("")}
            aria-label="Dismiss notification"
          >
            <FiX />
          </button>
        </div>
      )}
    </div>
  );
}

export default PWAInstallPrompt;
