import { describe, expect, it } from "vitest";
import { cardToCustomerFields } from "./business-card";

describe("business card → customer form (CRM-08)", () => {
  it("maps and cleans the fields", () => {
    expect(cardToCustomerFields({
      company: "Navrang Dyes Pvt Ltd", person: "Ketan Shah", designation: "Purchase Manager",
      phones: ["0265 2345678", "+91 98251 33410"], emails: ["not an email", "Ketan@Navrang.example"],
      gstin: "24aaacn1234f1z5", address: "Plot 4012, GIDC", city: "Ankleshwar", website: null,
    })).toEqual({
      name: "Navrang Dyes Pvt Ltd", contactName: "Ketan Shah", designation: "Purchase Manager", phone: "9825133410",
      email: "ketan@navrang.example", gstin: "24AAACN1234F1Z5", city: "Ankleshwar", billingAddress: "Plot 4012, GIDC",
    });
  });

  it("uses the person as the name when there is no company, and drops bad values", () => {
    expect(cardToCustomerFields({ company: null, person: "Meena Patel", designation: null, phones: ["12345"], emails: [], gstin: "XYZ", address: null, city: null, website: null }))
      .toEqual({ name: "Meena Patel" });
  });
});
