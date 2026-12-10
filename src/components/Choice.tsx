import * as Select from "@radix-ui/react-select";
import { Children, isValidElement, type ReactNode } from "react";
import { Check, ChevronDown } from "../lib/icons";

// Prefix real values so an empty string (e.g. "Disconnected") is selectable.
export function Choice({
  value,
  onValueChange,
  children,
  disabled,
  required,
  title,
  "aria-label": label,
}: {
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
  disabled?: boolean;
  required?: boolean;
  title?: string;
  "aria-label"?: string;
}) {
  const items = Children.toArray(children).filter(
    isValidElement<{ value: string; disabled?: boolean; children: ReactNode }>,
  );
  return (
    <Select.Root
      value={"v:" + value}
      onValueChange={(key) => onValueChange(key.slice(2))}
      disabled={disabled}
      required={required}
    >
      <Select.Trigger
        type="button"
        aria-label={label}
        title={title}
        className="choice-trigger"
      >
        <Select.Value />
        <Select.Icon>
          <ChevronDown size={13} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="choice-menu"
          position="popper"
          sideOffset={5}
          collisionPadding={10}
        >
          <Select.Viewport>
            {items.map(({ props }) => (
              <Select.Item
                className="choice-option"
                key={props.value}
                value={"v:" + props.value}
                disabled={props.disabled}
              >
                <Select.ItemText>{props.children}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check size={14} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
