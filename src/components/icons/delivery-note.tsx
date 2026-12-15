import { createLucideIcon } from "lucide-react";

const DeliveryNoteIcon = createLucideIcon("delivery-note", [
  [
    "path",
    {
      d: "M9.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v3.5",
      key: "document",
    },
  ],
  ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5", key: "document-fold" }],
  ["path", { d: "M10.5 13.5h7.5v6.5h-7.5zM18 15h2.5l2.5 2.7V20H18", key: "delivery-vehicle" }],
  ["circle", { cx: "14.5", cy: "21.5", r: "1.5", key: "left-wheel" }],
  ["circle", { cx: "20.5", cy: "21.5", r: "1.5", key: "right-wheel" }],
]);

export default DeliveryNoteIcon;
