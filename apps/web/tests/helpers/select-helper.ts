import { screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

export async function selectStudioOption(
  user: ReturnType<typeof userEvent.setup>,
  trigger: HTMLElement,
  value: string,
): Promise<void> {
  await user.click(trigger);
  const listboxes = await screen.findAllByRole("listbox");
  const listbox = listboxes[listboxes.length - 1]!;
  const options = within(listbox).getAllByRole("option");
  const matched = options.find((el) => el.getAttribute("data-value") === value);
  if (!matched) {
    const available = options
      .map(
        (el) =>
          `${el.getAttribute("data-value") ?? ""}(${el.textContent ?? ""})`,
      )
      .join(", ");
    throw new Error(
      `StudioSelect option with data-value="${value}" not found. Available: [${available}]`,
    );
  }
  await user.click(matched);
}

export async function getStudioSelectOptionValues(
  user: ReturnType<typeof userEvent.setup>,
  trigger: HTMLElement,
): Promise<string[]> {
  await user.click(trigger);
  const listboxes = await screen.findAllByRole("listbox");
  const listbox = listboxes[listboxes.length - 1]!;
  const values = within(listbox)
    .getAllByRole("option")
    .map((el) => el.getAttribute("data-value") ?? "");
  await user.keyboard("{Escape}");
  return values;
}
