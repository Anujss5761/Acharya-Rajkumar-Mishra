const bcrypt = require("bcryptjs");
const { Service, User } = require("../models");

// Services from the old website. Prices start at 0 ("fee on request"); set them in Admin → Services.
const DEFAULT_SERVICES = [
  ["Kundli Dosh", "☉", "Identify doshas in the horoscope and get appropriate remedies for peace and growth.", true],
  ["Marriage", "◉", "Marriage prediction, compatibility checking and relationship guidance.", true],
  ["Own Career", "▲", "Understand your strengths and find the right career path with horoscope guidance.", true],
  ["Kundli Matching", "✧", "Guna milan and detailed compatibility analysis before marriage.", true],
  ["Business Guidance", "◆", "Timing, partnerships and direction for your business through your chart.", false],
  ["Numerology", "✺", "Decode your life path, destiny number and personal traits through numerology.", false],
  ["Name Analysis", "✦", "Insights into the energy and influence of your name.", false],
  ["Gem Stone", "◇", "Find the suitable gemstone for your birth chart and planetary balance.", false],
  ["Health Tips", "✚", "Astrological guidance and wellness suggestions for a balanced lifestyle.", false],
  ["Pregnancy", "♀", "Guidance on childbirth timing, family happiness and spiritual remedies.", false],
  ["Festival", "✹", "The spiritual importance of festivals and the right rituals to follow.", false],
  ["Workshop Lesson", "☸", "Spiritual workshops and learning sessions for deeper astrological knowledge.", false]
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function ensureServices() {
  if ((await Service.estimatedDocumentCount()) > 0) return 0;
  await Service.insertMany(
    DEFAULT_SERVICES.map(([name, icon, summary, featured], i) => ({
      name,
      slug: slug(name),
      icon,
      summary,
      description: summary,
      price: 0,
      durationMins: 45,
      featured,
      sortOrder: i
    }))
  );
  return DEFAULT_SERVICES.length;
}

async function ensureAdmin() {
  const email = (process.env.ADMIN_EMAIL || "").toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD || "";
  if (!email || password.length < 8) return null;
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== "admin") {
      existing.role = "admin";
      await existing.save();
    }
    return existing;
  }
  return User.create({
    name: "Admin",
    email,
    passwordHash: await bcrypt.hash(password, 12),
    role: "admin"
  });
}

module.exports = { ensureServices, ensureAdmin, DEFAULT_SERVICES };
