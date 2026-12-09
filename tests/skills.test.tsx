import React, { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SkillPicker } from "../src/components/SkillPicker";
afterEach(cleanup);
it("selects Computer Use in the composer and explains screenshot sharing", () => {
  const change = vi.fn();
  function Harness() {
    const [selected, setSelected] = useState<string[]>([]);
    return (
      <SkillPicker
        selected={selected}
        disabled={false}
        busy={false}
        target="This computer"
        vision={false}
        change={async (ids) => {
          change(ids);
          setSelected(ids);
        }}
        notify={() => {}}
      />
    );
  }
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: "Choose agent skills" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^Computer Use/ }));
  expect(change).toHaveBeenCalledWith(["computer-use"]);
  expect(
    screen.getByText(/Computer Use sends screenshots/),
  ).toBeInTheDocument();
  expect(screen.getByText(/vision model required/)).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(
    screen.queryByRole("region", { name: "Agent skills" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Choose agent skills" }),
  ).toHaveAttribute("aria-expanded", "false");
});
it("keeps skill selection disabled during an active run", () => {
  render(
    <SkillPicker
      selected={["computer-use"]}
      disabled
      busy={false}
      target="VM · Lab"
      vision
      change={vi.fn()}
      notify={() => {}}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Choose agent skills" }),
  ).toBeDisabled();
});
