import TelegramSettings from "./TelegramSettings";
import "./Settings.css";

// The alarm tab: Telegram new-mail alerts, including which senders are always
// alerted (even when not addressed to a watched account) and which never are.
export default function AlertPage() {
  return (
    <div className="st-root">
      <span className="st-title">알람</span>
      <TelegramSettings />
    </div>
  );
}
