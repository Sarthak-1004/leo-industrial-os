import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";

export function NoAccess({ message }: { message: string }) {
  return (
    <Card className="flex flex-col items-center gap-sm py-2xl text-center">
      <Icon name="lock" className="text-[24px] text-text-muted" />
      <p className="max-w-md text-body-sm text-text-muted">{message}</p>
    </Card>
  );
}
