// src/pages/Support/brandEmail.js — the email a complaint sends to its brand's
// desk (172), built from the Brand card row (sp_FetchTicketBrand). Pure: the
// agent's own mail app sends it (mailto), then they press "Mark sent".
import { formatDate } from "../../utils/format";

const line = (label, value) => (value ? `${label}: ${value}` : null);

// The model, without saying the code twice: imported names often carry it
// ("Samsung TV UA43F5600FUXXL"), so then the name alone is the model.
export function modelText(b, both) {
  const { ProductName: name, ProductCode: code } = b;
  if (name && code && !name.toUpperCase().includes(String(code).toUpperCase())) return both(name, code);
  return name || code || null;
}

export function buildBrandEmail(b) {
  const address = [b.Address, b.City, b.Pincode].filter(Boolean).join(", ");
  const model = modelText(b, (name, code) => `${name} (model ${code})`);
  const subject = `Service complaint ${b.TicketNo}${model ? ` - ${b.ProductCode || b.ProductName}` : ""} - ${b.CustomerName ?? ""}`.trim();
  const body = [
    `Dear ${b.BrandName ?? "brand"} service team,`,
    "",
    "Please register this service complaint for our customer and reply with your complaint number.",
    "",
    line("Our reference", b.TicketNo),
    line("Category", b.Category),
    line("Customer", b.CustomerName),
    line("Contact person", b.ContactPerson),
    line("Mobile", [b.Mobile, b.AltMobile].filter(Boolean).join(" / ")),
    line("Address", address),
    line("Product", model),
    line("Serial number", b.SerialNo),
    line("Purchase date", b.PurchaseDate ? formatDate(b.PurchaseDate) : null),
    line("Problem", b.Subject),
    b.Description ? `\n${b.Description}` : null,
    "",
    "Thank you.",
  ].filter((l) => l !== null).join("\n");
  return { to: (b.DeskEmail ?? "").split(",").map((s) => s.trim()).filter(Boolean).join(","), subject, body };
}

export const mailtoHref = ({ to, subject, body }) =>
  `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
