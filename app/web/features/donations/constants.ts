// Donation amounts are all in USD.
// Keep in sync with DONATION_MIN_AMOUNT_USD and PATRON_MIN_AMOUNT_USD in app/backend/src/couchers/constants.py
export const DONATION_MIN_AMOUNT = 2;
export const PATRON_MIN_AMOUNT = 50;
export const ANONYMOUS_DONATION_MIN_AMOUNT = 50;
// above this, we ask donors to contact us to arrange a lower fee transfer
export const BENEFACTOR_MIN_AMOUNT = 1000;
// the example amounts suggested in the donations page text
export const DONATION_SUGGESTED_AMOUNTS = [5, 20, 50] as const;
export const DONATIONS_BOX_VALUES = [3, 5, 10, 15, 50, 100, 500];
export const DONATIONS_BOX_YEARLY_VALUES = [25, 50, 100, 150, 250, 500, 1000];
// index into the above, i.e. the amount pre-selected when the box loads
export const DONATIONS_BOX_DEFAULT_VALUE_INDEX = 2;
export const BENEFACTOR_EMAIL = "benefactor@couchers.org";
export const SUPPORT_EMAIL = "support@couchers.org";
