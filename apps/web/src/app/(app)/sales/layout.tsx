import { SalesTabs } from "./sales-tabs";

export default function SalesLayout({ children }: LayoutProps<"/sales">) {
  return (
    <>
      <SalesTabs />
      {children}
    </>
  );
}
