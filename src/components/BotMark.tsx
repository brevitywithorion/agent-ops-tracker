export function BotMark({ color, working, waiting = false }: { color: string; working: boolean; waiting?: boolean }) {
  return (
    <svg className="bot-body" width="54" height="52" viewBox="0 0 54 52" aria-hidden>
      <ellipse cx="27" cy="48" rx="12" ry="3" fill="rgba(0,0,0,0.35)" />
      <rect x="14" y="22" width="26" height="20" rx="8" fill={color} />
      <rect x="18" y="27" width="18" height="8" rx="4" fill="#0b1220" opacity="0.35" />
      <circle cx="27" cy="16" r="12" fill="#f4f7fb" />
      <rect x="18" y="12" width="18" height="8" rx="4" fill="#102033" />
      <circle cx="23" cy="16" r="1.7" fill={working ? "#9dffd0" : waiting ? "#f2c879" : "#d7e6ff"} />
      <circle cx="31" cy="16" r="1.7" fill={working ? "#9dffd0" : waiting ? "#f2c879" : "#d7e6ff"} />
      <rect x="25" y="2" width="4" height="5" rx="2" fill={color} />
      <circle cx="27" cy="2" r="2.2" fill={working ? "#fff4c2" : waiting ? "#e8b45a" : color} />
      {working ? <circle cx="27" cy="16" r="15" fill="none" stroke={color} strokeOpacity="0.7" strokeWidth="1.5" /> : null}
      {waiting ? <circle cx="27" cy="16" r="15" fill="none" stroke="#e8b45a" strokeOpacity="0.75" strokeWidth="1.5" strokeDasharray="3 3" /> : null}
    </svg>
  );
}
