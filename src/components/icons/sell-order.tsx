import { createLucideIcon } from "lucide-react";

const SellOrderIcon = createLucideIcon("sell-order", [
  [
    "path",
    {
      d: "M9.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v2.5",
      key: "document",
    },
  ],
  ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5", key: "document-fold" }],
  ["path", { d: "M9 13.5h2.5l2 6.5h7a1 1 0 0 0 1-.8l1-5.7H10.5", key: "cart" }],
  ["circle", { cx: "14.5", cy: "21.5", r: "1.5", key: "left-wheel" }],
  ["circle", { cx: "20", cy: "21.5", r: "1.5", key: "right-wheel" }],
]);

export default SellOrderIcon;
