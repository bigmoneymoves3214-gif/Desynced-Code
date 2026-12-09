import { Cable } from "../lib/icons";
const assets: Record<string, string> = {
  deepseek: "deepseek-color",
  openai: "openai",
  anthropic: "anthropic",
  gemini: "gemini-color",
  openrouter: "openrouter",
};
export function ProviderIcon({
  kind,
  size = 24,
}: {
  kind: string;
  size?: number;
}) {
  const asset = assets[kind];
  return asset ? (
    <img
      src={`/brands/${asset}.svg`}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={`provider-brand ${["openai", "anthropic", "openrouter"].includes(kind) ? "mono" : ""}`}
    />
  ) : (
    <Cable size={size} aria-hidden="true" />
  );
}
