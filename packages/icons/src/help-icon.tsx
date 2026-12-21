import { CircleQuestionMark } from "lucide-react";
import type { JSX } from "react";

import type { IconProps } from "./types";

export const HelpIcon = (props: IconProps): JSX.Element => (
  <CircleQuestionMark {...props} />
);
