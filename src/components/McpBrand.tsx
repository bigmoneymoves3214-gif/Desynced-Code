import mark from "../assets/unknowncheats.png";

export function UnknownCheatsIcon({ size = 16 }: { size?: number }) {
  return (
    <img
      src={mark}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="uc-brand-icon"
    />
  );
}

export function ToolLabel({ name }: { name: string }) {
  const prefix = "mcp__uc-forum__";
  if (!name.startsWith(prefix)) return <>{name.replaceAll("_", " ")}</>;
  const action = name
    .slice(prefix.length)
    .replace(/^uc_/, "")
    .replaceAll("_", " ");
  return (
    <span className="uc-tool-label">
      <UnknownCheatsIcon />
      UnknownCheats · {action}
    </span>
  );
}
