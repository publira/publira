"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import {
  DEFAULT_TENANT_THEME,
  DEFAULT_TENANT_THEME_COLORS,
  DEFAULT_TENANT_THEME_FONT_FAMILIES,
  isTenantThemeColor,
  isTenantThemeFontFamily,
  toPubliraThemeCssVariables,
} from "@publira/utils/theme-css-variables";
import type {
  TenantTheme,
  TenantThemeColors,
  TenantThemeFontFamilies,
} from "@publira/utils/theme-css-variables";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangeEvent, ReactNode } from "react";

import { useClientMessages } from "#components/client-message";

import { deriveDarkPalette } from "../_lib/dark-palette";
import type {
  DarkThemeSettingsActionState,
  ThemeSettingsActionState,
} from "../branding-types";
import { ThemePreviewThemeContext } from "./theme-preview-frame";

type ThemeKey = keyof TenantTheme;

interface ThemeSettingsContextValue {
  theme: TenantTheme;
  /** Replaces the palette with `next`, the one an edit made of it. */
  setTheme: (next: TenantTheme) => void;
}

/** The palette the fields below it edit: the light one, or the dark one inside `DarkScope`. */
const ThemeSettingsContext = createContext<ThemeSettingsContextValue | null>(
  null
);

interface DarkThemeContextValue {
  darkTheme: TenantThemeColors;
  setDarkTheme: (darkTheme: TenantThemeColors) => void;
  /** The light palette the form holds, half-typed codes included. */
  lightTheme: TenantTheme;
  /** The light palette the server last returned: on opening the screen, or from a save on it. */
  savedLightTheme: TenantTheme;
}

const DarkThemeContext = createContext<DarkThemeContextValue | null>(null);

/** Adopts the light palette a save stored. */
const StoredThemeContext = createContext<
  ((stored: TenantTheme) => void) | null
>(null);

const useThemeSettings = () => {
  const context = use(ThemeSettingsContext);

  if (!context) {
    throw new Error("ThemeSettingsScope is required.");
  }

  return context;
};

const useDarkTheme = () => {
  const context = use(DarkThemeContext);

  if (!context) {
    throw new Error("ThemeSettingsScope is required.");
  }

  return context;
};

const useStoredTheme = () => {
  const adoptStoredTheme = use(StoredThemeContext);

  if (!adoptStoredTheme) {
    throw new Error("ThemeSettingsScope is required.");
  }

  return adoptStoredTheme;
};

// SAFETY: `DEFAULT_TENANT_THEME_COLORS` is a `TenantThemeColors`, so its keys
// are that type's keys and no others.
const THEME_COLOR_KEYS = Object.keys(
  DEFAULT_TENANT_THEME_COLORS
) as (keyof TenantThemeColors)[];

const THEME_TYPEFACE_KEYS = [
  "sansFontFamily",
  "serifFontFamily",
] as const satisfies (keyof TenantThemeFontFamilies)[];

/** The colors of a theme, without the typefaces the dark palette has none of. */
const pickThemeColors = (theme: TenantThemeColors): TenantThemeColors => {
  const colors = { ...DEFAULT_TENANT_THEME_COLORS };

  for (const key of THEME_COLOR_KEYS) {
    colors[key] = theme[key];
  }

  return colors;
};

/**
 * `theme` with an empty typeface stack spelled out as the brand default it
 * stands for: `toPubliraThemeCssVariables` writes nothing for an empty stack,
 * which on the document would leave the typeface painted before it in place.
 */
const withDefaultTypefaces = (theme: TenantTheme): TenantTheme => ({
  ...theme,
  sansFontFamily:
    theme.sansFontFamily.trim() ||
    DEFAULT_TENANT_THEME_FONT_FAMILIES.sansFontFamily,
  serifFontFamily:
    theme.serifFontFamily.trim() ||
    DEFAULT_TENANT_THEME_FONT_FAMILIES.serifFontFamily,
});

/** Every property `paintDocument` writes on the document. */
const DOCUMENT_THEME_PROPERTIES = Object.keys(
  toPubliraThemeCssVariables(withDefaultTypefaces(DEFAULT_TENANT_THEME))
);

/** Paints the console in `theme`, over the colors `/theme.css` gives it. */
const paintDocument = (theme: TenantTheme) => {
  const { style } = document.documentElement;
  const vars = toPubliraThemeCssVariables(withDefaultTypefaces(theme));

  for (const [property, value] of Object.entries(vars)) {
    style.setProperty(property, value);
  }
};

/** The theme properties the document carries itself, over `/theme.css`. */
const readDocumentPaint = (): [string, string][] => {
  const { style } = document.documentElement;

  return DOCUMENT_THEME_PROPERTIES.flatMap((property): [string, string][] => {
    const value = style.getPropertyValue(property);

    return value ? [[property, value]] : [];
  });
};

/** Hands the console back to `/theme.css`, under the properties of `paint`. */
const restoreDocumentPaint = (paint: [string, string][]) => {
  const { style } = document.documentElement;

  for (const property of DOCUMENT_THEME_PROPERTIES) {
    style.removeProperty(property);
  }

  for (const [property, value] of paint) {
    style.setProperty(property, value);
  }
};

/**
 * `next`, with each value the console cannot be painted in yet — a color short
 * of a whole `#RRGGBB`, a typeface stack the stylesheet would refuse — kept at
 * what `fallback` holds. `toPubliraThemeCssVariables` replaces such a value with
 * the brand default, so painting it as typed would flash the console in the
 * default while a code is half typed.
 */
const paintableTheme = (
  fallback: TenantTheme,
  next: TenantTheme
): TenantTheme => {
  const theme = { ...fallback };

  for (const key of THEME_COLOR_KEYS) {
    if (isTenantThemeColor(next[key].trim())) {
      theme[key] = next[key];
    }
  }

  for (const key of THEME_TYPEFACE_KEYS) {
    if (isTenantThemeFontFamily(next[key])) {
      theme[key] = next[key];
    }
  }

  return theme;
};

/**
 * The palettes the forms hold, shared by their fields and the preview tab, so
 * switching tabs keeps what was typed. Seeded once per mount; a save replaces
 * a palette with the one the server stored.
 *
 * A tenant with no dark palette starts from one derived from its light
 * palette, so the dark fields always have colors to edit.
 *
 * An edit to the light palette also paints the console itself, so the staff
 * member sees the screen they work in wearing it; the dark palette is seen in
 * its preview alone, since the console is drawn in light colors. Leaving the
 * screen takes back what was not saved, and puts back what the document
 * carried when the screen opened: a save on an earlier visit left its palette
 * there. A palette a save stored stays painted instead, because the document's
 * `/theme.css` was read before that save. A screen the router hid rather than
 * unmounted is left the same way, and paints the console again when it is
 * shown, since its fields still hold what was typed.
 */
const ThemeSettingsScope = ({
  children,
  initialDarkTheme,
  initialTheme,
}: {
  children: ReactNode;
  initialDarkTheme: TenantThemeColors | null;
  initialTheme: TenantTheme;
}) => {
  const [theme, setTheme] = useState<TenantTheme>(initialTheme);

  const [darkTheme, setDarkTheme] = useState<TenantThemeColors>(
    () => initialDarkTheme ?? deriveDarkPalette(initialTheme)
  );

  /** What the edits painted the console in, or `null` before the first one. */
  const paintedTheme = useRef<TenantTheme | null>(null);

  /** The palette a save made on this screen stored, if one did. */
  const [storedTheme, setStoredTheme] = useState<TenantTheme | null>(null);

  const restoreDocument = useEffectEvent((paint: [string, string][]) => {
    if (storedTheme) {
      paintDocument(storedTheme);
    } else {
      restoreDocumentPaint(paint);
    }
  });

  const repaintDocument = useEffectEvent(() => {
    if (paintedTheme.current) {
      paintDocument(paintedTheme.current);
    }
  });

  useEffect(() => {
    const paint = readDocumentPaint();
    repaintDocument();

    return () => {
      restoreDocument(paint);
    };
  }, []);

  const context = useMemo(
    () => ({
      setTheme: (next: TenantTheme) => {
        setTheme(next);
        paintedTheme.current = paintableTheme(
          paintedTheme.current ?? initialTheme,
          next
        );
        paintDocument(paintedTheme.current);
      },
      theme,
    }),
    [initialTheme, theme]
  );

  const adoptStoredTheme = useCallback((stored: TenantTheme) => {
    setTheme(stored);
    setStoredTheme(stored);
    paintedTheme.current = stored;
    paintDocument(stored);
  }, []);

  const savedLightTheme = storedTheme ?? initialTheme;

  const darkContext = useMemo(
    () => ({ darkTheme, savedLightTheme, setDarkTheme, lightTheme: theme }),
    [darkTheme, savedLightTheme, theme]
  );

  return (
    <ThemeSettingsContext value={context}>
      <StoredThemeContext value={adoptStoredTheme}>
        <DarkThemeContext value={darkContext}>
          <ThemePreviewThemeContext value={theme}>
            {children}
          </ThemePreviewThemeContext>
        </DarkThemeContext>
      </StoredThemeContext>
    </ThemeSettingsContext>
  );
};

/**
 * Points the fields and the preview below it at the dark palette. The dark
 * palette carries no typefaces of its own, so it is shown in the light
 * palette's.
 */
const DarkThemeScope = ({ children }: { children: ReactNode }) => {
  const { darkTheme, lightTheme, setDarkTheme } = useDarkTheme();
  const { sansFontFamily, serifFontFamily } = lightTheme;

  const context = useMemo(
    () => ({
      setTheme: (next: TenantTheme) => {
        setDarkTheme(pickThemeColors(next));
      },
      theme: { ...darkTheme, sansFontFamily, serifFontFamily },
    }),
    [darkTheme, sansFontFamily, serifFontFamily, setDarkTheme]
  );

  return (
    <ThemeSettingsContext value={context}>
      <ThemePreviewThemeContext value={context.theme}>
        {children}
      </ThemePreviewThemeContext>
    </ThemeSettingsContext>
  );
};

/** Adopts the palette a save stored, normalization included, so the fields show what a reload would. */
const ThemeSettingsSaved = () => {
  const adoptStoredTheme = useStoredTheme();
  ActionForm.useSettled<NonNullable<ThemeSettingsActionState>>((state) => {
    if (state?.ok) {
      adoptStoredTheme(state.theme);
    }
  });

  return null;
};

/**
 * Adopts the dark palette a save stored, or, once a delete leaves none, the one
 * a tenant without one starts from: derived from the light palette the server
 * holds, not from light edits the delete did not save.
 */
const DarkThemeSettingsSaved = () => {
  const { savedLightTheme, setDarkTheme } = useDarkTheme();
  ActionForm.useSettled<NonNullable<DarkThemeSettingsActionState>>((state) => {
    if (state?.ok) {
      setDarkTheme(state.darkTheme ?? deriveDarkPalette(savedLightTheme));
    }
  });

  return null;
};

/**
 * Replaces every dark color with the one derived from the light palette the
 * form holds, a light color whose code is not whole yet taken as the server
 * last returned it.
 */
const DeriveDarkThemeFromLight = ({ children }: { children: ReactNode }) => {
  const { lightTheme, savedLightTheme, setDarkTheme } = useDarkTheme();

  return (
    <Button
      onClick={() => {
        setDarkTheme(
          deriveDarkPalette(paintableTheme(savedLightTheme, lightTheme))
        );
      }}
      type="button"
      variant="outline"
    >
      {children}
    </Button>
  );
};

const useThemeField = (field: ThemeKey) => {
  const { setTheme, theme } = useThemeSettings();

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    setTheme({ ...theme, [field]: event.target.value });
  };

  return { onChange, value: theme[field] };
};

/** The id of the label of the color field around it, which also names its swatch. */
const ColorLabelIdContext = createContext<string | null>(null);

const useColorLabelId = () => {
  const labelId = use(ColorLabelIdContext);

  if (!labelId) {
    throw new Error("ThemeSettings.ColorField is required.");
  }

  return labelId;
};

/** A color of the palette: a `Field` whose label names both the text input and the swatch. */
const ThemeSettingsColorField = ({ children }: { children: ReactNode }) => {
  const labelId = useId();

  return (
    <ColorLabelIdContext value={labelId}>
      <Field.Root>{children}</Field.Root>
    </ColorLabelIdContext>
  );
};

/** The label of a color field, which the swatch's `aria-labelledby` names it by. */
const ThemeSettingsColorLabel = (props: Omit<Field.LabelProps, "id">) => (
  <Field.Label {...props} id={useColorLabelId()} />
);

/** A color of the palette, typed as `#RRGGBB` or picked from the swatch. */
const ThemeSettingsColorInput = ({
  field,
  name,
}: {
  field: keyof TenantThemeColors;
  name: string;
}) => {
  const t = useClientMessages();
  const labelId = useColorLabelId();
  const pickerId = useId();
  const { onChange, value } = useThemeField(field);

  // `type="color"` turns anything short of a whole `#RRGGBB` into `#000000`,
  // so while a code is half typed the swatch and the picker hold the last
  // whole color the field had instead.
  const [heldColor, setHeldColor] = useState(value);
  const typedColor = value.trim();
  const swatchColor = isTenantThemeColor(typedColor) ? typedColor : heldColor;

  const onColorChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (isTenantThemeColor(typedColor)) {
      setHeldColor(typedColor);
    }

    onChange(event);
  };

  return (
    <div className="relative flex max-w-48 items-center">
      <label
        className="absolute left-2 h-6 w-6 shrink-0 cursor-pointer overflow-hidden rounded-control border has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed"
        htmlFor={pickerId}
        style={{ backgroundColor: swatchColor }}
      >
        <input
          aria-label={t("admin.settings.theme.color_picker")}
          aria-labelledby={`${labelId} ${pickerId}`}
          className="sr-only"
          id={pickerId}
          onChange={onColorChange}
          type="color"
          value={swatchColor.toLowerCase()}
        />
      </label>
      <Input
        className="pl-10"
        name={name}
        onChange={onColorChange}
        pattern="#[0-9a-fA-F]{6}"
        placeholder="#000000"
        required
        type="text"
        value={value}
      />
    </div>
  );
};

/** A CSS font stack of the palette; the placeholder is the stack an empty value falls back to. */
const ThemeSettingsFontFamilyInput = ({
  field,
  name,
  placeholder,
}: {
  field: keyof TenantThemeFontFamilies;
  name: string;
  placeholder: string;
}) => {
  const { onChange, value } = useThemeField(field);

  return (
    <Input
      maxLength={512}
      name={name}
      onChange={onChange}
      placeholder={placeholder}
      type="text"
      value={value}
    />
  );
};

export {
  ThemeSettingsScope as Root,
  ThemeSettingsColorField as ColorField,
  ThemeSettingsColorLabel as ColorLabel,
  ThemeSettingsColorInput as ColorInput,
  ThemeSettingsFontFamilyInput as FontFamilyInput,
  ThemeSettingsSaved as Saved,
  DarkThemeScope as DarkScope,
  DarkThemeSettingsSaved as DarkSaved,
  DeriveDarkThemeFromLight as DeriveFromLight,
};
