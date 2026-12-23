import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Input, Select } from "./field.component";

it("passes the attributes and events of a text field on", () => {
  const onChange = vi.fn();
  render(<Input aria-label="Name" aria-invalid value="" onChange={onChange} />);

  const input = screen.getByRole("textbox", { name: "Name" });
  expect(input.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(input, { target: { value: "x" } });
  expect(onChange).toHaveBeenCalledOnce();
});

it("offers the options of a select", () => {
  const onChange = vi.fn();
  render(
    <Select aria-label="Range" value="1" onChange={onChange}>
      <option value="1">One</option>
      <option value="2">Two</option>
    </Select>,
  );

  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: "Range" });
  expect(select.value).toBe("1");
  fireEvent.change(select, { target: { value: "2" } });
  expect(onChange).toHaveBeenCalledOnce();
});
