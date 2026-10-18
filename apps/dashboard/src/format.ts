/** Show only the last 4 digits so screenshots and screen-sharing do not leak customers' numbers. */
export const maskPhone = (phone: string) => `••••${phone.slice(-4)}`;

export const formatInr = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

export const titleCase = (value: string) =>
  value.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;
