import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_Devanagari, Noto_Sans_Gujarati, Source_Code_Pro } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const sourceCodePro = Source_Code_Pro({ variable: "--font-source-code-pro", subsets: ["latin"] });
const notoGujarati = Noto_Sans_Gujarati({
  variable: "--font-gujarati",
  subsets: ["gujarati"],
  weight: ["400", "500", "600", "700"],
});
const notoDevanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: { default: "Leo Industrial OS", template: "%s · Leo Industrial OS" },
  description: "Collect faster. Never miss an enquiry.",
  applicationName: "Leo Industrial OS",
};

export const viewport: Viewport = {
  themeColor: "#1B2333",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${sourceCodePro.variable} ${notoGujarati.variable} ${notoDevanagari.variable} h-full`}
    >
      <body className="min-h-full">{children}</body>
    </html>
  );
}
