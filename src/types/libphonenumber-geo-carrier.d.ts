declare module "libphonenumber-geo-carrier" {
  import type { PhoneNumber } from "libphonenumber-js/max";

  export function geocoder(
    phoneNumber: PhoneNumber,
    lang?: string
  ): Promise<string | null>;

  export function carrier(
    phoneNumber: PhoneNumber,
    lang?: string
  ): Promise<string | null>;

  export function timezones(
    phoneNumber: PhoneNumber
  ): Promise<string[] | null>;
}
