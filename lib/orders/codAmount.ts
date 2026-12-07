// Cash Pathao collects, rounded to the nearest 10 taka (5 goes up): 1655 → 1660, 2142 → 2140.
// Only the booking is rounded; the order's own total is left as it is.
// The website rounds its own bookings the same way (app/Services/Courier/Pathao.php).
export const codAmount = (amount: number): number =>
  amount >= 10 ? Math.round(amount / 10) * 10 : Math.round(amount);

/** Whether a parcel's amount is this order's: exact (booked by hand or before rounding) or rounded. */
export const isCodOf = (parcelAmount: number, orderAmount: number): boolean =>
  Math.abs(parcelAmount - orderAmount) <= 1 || parcelAmount === codAmount(orderAmount);
