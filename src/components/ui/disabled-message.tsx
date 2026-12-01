import { DIV_DISABLED_MESSAGE_TEST_ID } from "@/lib/test-ids";
export default function DisabledMessage({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid={DIV_DISABLED_MESSAGE_TEST_ID}
      className="absolute inset-0 z-30 grid h-full w-full place-items-center rounded-[inherit] bg-white/60"
    >
      <p className="max-w-[90%] rounded-md border-2 border-black bg-white p-2 text-sm text-black">{children}</p>
    </div>
  );
}
