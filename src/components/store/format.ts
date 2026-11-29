export const money = (n: number, cur = "EGP") =>
  `${Math.round(n).toLocaleString("en-US")} ${cur === "EGP" ? "ج.م" : cur}`;
export const num = (n: number) => Math.round(n).toLocaleString("en-US");
