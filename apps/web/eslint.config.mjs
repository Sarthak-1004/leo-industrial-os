import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // LANG-01: every word a user reads comes from the en/gu/hi dictionaries. Text written straight
  // into JSX fails lint; only punctuation, symbols, acronyms and names that are never translated may appear.
  {
    files: ["src/**/*.tsx"],
    rules: {
      "react/jsx-no-literals": [
        "error",
        {
          noStrings: false,
          ignoreProps: true,
          allowedStrings: [
            "·", "· v", ":", "(", ")", "%", "%)", "#", "—", "→", "←", "✓", "👍", "👎", "+91",
            "d", "v", "L",
            "GSTIN", "GSTIN:", "HSN", "FEFO", "Sec 43B(h)",
            "Leo", "Leo Industrial OS", "KesariX", "KesariX Technology",
            "English", "ગુજરાતી", "हिंदी",
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
