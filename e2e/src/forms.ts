import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * Fill a text field and confirm the value that arrived is the whole value.
 *
 * The consoles' fields are controlled React inputs. `fill` selects what is
 * there and replaces it, and a re-render landing between those two steps —
 * hydration finishing on a loaded runner, say — collapses the selection, so
 * the new text is inserted in front of the old one instead of replacing it.
 * The result is a form that submits both, which fails much later and reads
 * like a product defect. Asserting the value here turns that into a retry.
 */
export const fillField = async (
  field: Locator,
  value: string
): Promise<void> => {
  await expect(async () => {
    await field.fill(value);
    await expect(field).toHaveValue(value, { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
};

/**
 * Type `wallClock` into the wall clock of a console `InstantInput`, once the
 * form can post it.
 *
 * The form posts the instant in the hidden field in front of the wall clock,
 * which React writes from what was typed. A wall clock typed before the form
 * hydrates is put back by hydration and never reaches that field, so the save
 * that follows reports success and posts no time — while the wall clock itself
 * still shows what was typed, which is why {@link fillField} cannot tell. The
 * fill is repeated until the hidden field has moved off the value the page
 * opened with.
 *
 * A field already showing `wallClock` posts that time as it is, and is left
 * alone: refilling it would change nothing to wait for.
 */
export const fillInstantInput = async (
  field: Locator,
  wallClock: string
): Promise<void> => {
  if ((await field.inputValue()) === wallClock) {
    return;
  }

  const posted = field.locator(
    "xpath=preceding-sibling::input[@type='hidden'][1]"
  );

  const opened = await posted.inputValue();

  await expect(async () => {
    await field.fill(wallClock);
    await expect(posted).not.toHaveValue(opened, { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
};

/**
 * Give a file input `files`, once the form has taken them: `received` is what
 * the form shows only after React has read the choice — the dialog it opens,
 * or the names it lists.
 *
 * Files set before the form hydrates reach the input and nothing else, and
 * setting the same ones again leaves the input's value where React last saw
 * it, so no change is reported. Emptying the input first is what makes every
 * attempt a change.
 *
 * An input whose form only posts what it holds — a key file, a whole
 * eye-catch, whose preview is all React does with the choice — keeps the files
 * whatever hydration does, and is given them directly.
 */
export const attachFiles = async (
  input: Locator,
  files: Parameters<Locator["setInputFiles"]>[0],
  received: Locator
): Promise<void> => {
  await expect(async () => {
    await input.setInputFiles([]);
    await input.setInputFiles(files);
    await expect(received).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
};

/**
 * Open the form `submit` belongs to when the console rendered it closed to the
 * signed-in role, as that role could in the browser's developer tools, so that
 * a spec can send the write the console does not offer and see what refuses it
 * behind the form.
 */
export const openClosedForm = async (submit: Locator): Promise<void> => {
  await submit.evaluate((button) => {
    const form = button.closest("form");

    if (!form) {
      throw new TypeError("The submit control is outside a form.");
    }

    // The console closes a form from inside it, and a whole section of a
    // screen by a fieldset around its forms.
    const around = [...document.querySelectorAll("fieldset")].filter(
      (fieldset) => fieldset.contains(form)
    );

    for (const control of [...form.elements, ...around]) {
      control.removeAttribute("disabled");
    }

    // The stylesheet takes the control's pointer events away by this one.
    delete button.dataset.disabled;
  });
};

/** What a console answers a write the signed-in role may not make. */
export const FORBIDDEN_MESSAGE =
  "You do not have permission to perform this action. Go back or use an account that does.";

/**
 * The status messages `scope` is showing. An `ActionForm` keeps its live region
 * on screen, empty, until its Action answers, so a bare `getByRole("status")`
 * also matches every form on the screen that has said nothing yet.
 */
export const statusMessage = (scope: Locator | Page): Locator =>
  scope.getByRole("status").filter({ hasText: /\S/u });
