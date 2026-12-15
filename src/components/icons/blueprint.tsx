import { createLucideIcon } from "lucide-react";

const BlueprintIconBase = createLucideIcon("blueprint", [
  ["path", { d: "M7.5 6.25h12.5A1.5 1.5 0 0 1 21.5 7.75v12a1.5 1.5 0 0 1-1.5 1.5H6.5", key: "page-frame" }],
  ["path", { d: "M7.5 6.25V5.25a2.5 2.5 0 0 0-5 0v14a2 2 0 0 0 2 2H6.5", key: "scroll-outline" }],
  ["path", { d: "M7.5 6.25v9.8c0 1.1-.7 1.8-1.6 1.6-.6-.2-1.15.4-1.15 1.4 0 1.1.9 2.2 1.75 2.2", key: "scroll-roll" }],
  ["path", { d: "m11 16.95v-5.8h5l2 2.4v3.4z", key: "blueprint-outline" }],
]);

export default function BlueprintIcon() {
  return <BlueprintIconBase className="size-7" />;
}
