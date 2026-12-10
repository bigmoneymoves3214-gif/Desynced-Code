import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Message } from "../src/lib/types";
import { ContextMeter, contextUsage } from "../src/components/ContextMeter";
afterEach(cleanup);
it("rounds the tooltip independently of the pie fill and opens context details", () => {
  const open = vi.fn();
  const view = render(
    <ContextMeter used={232100} limit={840000} open={open} />,
  );
  expect(screen.getByRole("tooltip")).toHaveTextContent("232k/840k");
  expect(
    Number(
      view.container
        .querySelector("circle[pathLength]")!
        .getAttribute("stroke-dasharray")!
        .split(" ")[0],
    ),
  ).toBeCloseTo(232100 / 840000);
  fireEvent.click(screen.getByRole("button", { name: "Open context details" }));
  expect(open).toHaveBeenCalledOnce();
  view.rerender(<ContextMeter used={900000} limit={840000} open={open} />);
  expect(view.container.querySelector("circle[pathLength]")).toHaveAttribute(
    "stroke-dasharray",
    "1 1",
  );
});
it("labels estimated counts and an unknown model limit", () => {
  const view = render(<ContextMeter used={0} limit={32000} open={() => {}} />);
  expect(screen.getByRole("tooltip")).toHaveTextContent("0/32k");
  view.rerender(
    <ContextMeter used={1200} limit={32000} estimated open={() => {}} />,
  );
  expect(screen.getByRole("tooltip")).toHaveTextContent("≈1k/32k");
  view.rerender(<ContextMeter used={1200} open={() => {}} />);
  expect(screen.getByRole("tooltip")).toHaveTextContent(
    "Context window unknown",
  );
});

it("uses the compacted estimate until a later model response supplies actual usage", () => {
  const messages = [{id:"m",content:"Old response",toolCalls:[],usage:{inputTokens:20000,outputTokens:200}}] as unknown as Message[];
  const checkpoint = {lastMessageId:"m",beforeTokens:20200,afterTokens:1200,createdAt:1};
  expect(contextUsage(messages,0,checkpoint)).toEqual({used:1200,estimated:true});
  messages.push({id:"next",content:"New response",toolCalls:[],usage:{inputTokens:1500,outputTokens:100}} as unknown as Message);
  expect(contextUsage(messages,0,checkpoint)).toEqual({used:1600,estimated:false});
});
