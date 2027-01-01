import { useClientMessages } from "#components/client-message";

/**
 * What a ratio is called on screen. A key the API starts delivering before
 * `EYE_CATCH_ASPECTS` learns about it is named as an unknown ratio rather than
 * by its key, which is an identifier a reader has no use for.
 */
export const useEyeCatchAspectName = () => {
  const t = useClientMessages();

  return (variantType: string): string => {
    switch (variantType) {
      case "portrait": {
        return t("admin.eye_catch.aspect.names.portrait");
      }

      case "square": {
        return t("admin.eye_catch.aspect.names.square");
      }

      case "landscape": {
        return t("admin.eye_catch.aspect.names.landscape");
      }

      case "og": {
        return t("admin.eye_catch.aspect.names.og");
      }

      default: {
        return t("admin.eye_catch.aspect.names.other");
      }
    }
  };
};
