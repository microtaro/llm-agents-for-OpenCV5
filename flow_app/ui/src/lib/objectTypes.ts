import type { ObjectType } from "@/api/types";
import { t } from "@/i18n";

export const APP_TYPES: readonly ObjectType[] = ["settings"];

export const FIELD_VALUES: Readonly<Record<string, (value: string) => string>> = {
  group: (value) => t(`settings.group.${value}`),
};
