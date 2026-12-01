import AiSettings from "./AiSettings";
import "./Settings.css";

// The AI tab: everything about AI summaries (service + key, unit prices,
// the summary prompt, usage by period) lives here instead of in 설정.
export default function AiPage() {
  return (
    <div className="st-root">
      <span className="st-title">AI 설정</span>
      <AiSettings />
    </div>
  );
}
