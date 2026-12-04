import { useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { FiUser, FiShoppingBag, FiTruck, FiCheck, FiPhone, FiShield } from "react-icons/fi";

const userTypes = [
  { icon: FiUser,        label: "Farmer",      value: "farmer", desc: "Post & sell your farm produce" },
  { icon: FiShoppingBag, label: "Buyer",       value: "buyer",  desc: "Source fresh produce directly" },
  { icon: FiTruck,       label: "Aggregator",  value: "aggregator", desc: "Collect & distribute produce" },
];

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[^\\d+]/g, "");
  if (digits.startsWith("+254")) return digits;
  if (digits.startsWith("254")) return "+" + digits;
  if (digits.startsWith("0")) return "+254" + digits.slice(1);
  return digits.startsWith("+") ? digits : "+" + digits;
}

export default function Login() {
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const { refresh } = useAuth();

  const [step, setStep] = useState<"phone" | "code">("phone");
  const [selected, setSelected] = useState("farmer");
  const [phone, setPhone] = useState("");
  const [channel, setChannel] = useState<"whatsapp" | "sms">("whatsapp");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);

  const requestOtp = trpc.auth.requestOtp.useMutation({
    onSuccess: (data) => {
      setError(null);
      if (data?.devCode) {
        setDevCode(data.devCode);
        setCode(data.devCode);
      } else {
        setDevCode(null);
      }
      setStep("code");
    },
    onError: (e) => setError(e.message || "Could not send code"),
  });

  const verifyOtp = trpc.auth.verifyOtp.useMutation({
    onSuccess: async () => {
      setError(null);
      await utils.invalidate();
      await refresh();
      navigate("/");
    },
    onError: (e) => setError(e.message || "Invalid code"),
  });

  const handleSendCode = () => {
    setError(null);
    const p = normalizePhone(phone);
    if (p.length < 12) {
      setError("Enter a valid Kenyan phone number");
      return;
    }
    requestOtp.mutate({ phone: p, channel });
  };

  const handleVerify = () => {
    setError(null);
    if (code.length < 4) {
      setError("Enter the code you received");
      return;
    }
    verifyOtp.mutate({
      phone: normalizePhone(phone),
      code,
      name: name.trim() || undefined,
      userType: selected as "farmer" | "buyer" | "aggregator",
    });
  };

  return (
    <div className="min-h-screen bg-seed-cream flex flex-col">
      <div className="flex-1 flex flex-col items-center justify-center px-6">
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-seed-green to-seed-green-light flex items-center justify-center shadow-lg mb-4">
          <span className="text-4xl">🌱</span>
        </div>
        <h1 className="font-display text-2xl font-bold text-seed-brown mb-1">SeedPro Kenya</h1>
        <p className="text-xs text-seed-green font-semibold tracking-wider uppercase mb-2">Fresh From the Farm</p>
        <p className="text-sm text-text-secondary text-center mb-8 max-w-xs">
          Sign in with your phone number to manage your listings, orders and farm data.
        </p>

        {/* Role selector */}
        <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-3 self-start max-w-xs w-full">I am a…</p>
        <div className="w-full max-w-xs space-y-2 mb-6">
          {userTypes.map((type) => {
            const Icon = type.icon;
            const active = selected === type.value;
            return (
              <button
                key={type.value}
                onClick={() => setSelected(type.value)}
                className={`w-full flex items-center gap-3 p-3 rounded-xl border transition-all text-left ${
                  active ? "border-seed-green bg-seed-green/5 shadow-sm" : "border-light bg-white"
                }`}
              >
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${active ? "bg-seed-green" : "bg-seed-green/10"}`}>
                  <Icon className={`w-5 h-5 ${active ? "text-white" : "text-seed-green"}`} />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-text-primary">{type.label}</p>
                  <p className="text-[11px] text-text-secondary">{type.desc}</p>
                </div>
                {active && <FiCheck className="w-4 h-4 text-seed-green flex-shrink-0" />}
              </button>
            );
          })}
        </div>

        {step === "phone" && (
          <div className="w-full max-w-xs space-y-3">
            <div className="flex items-center gap-2 border border-light rounded-xl bg-white px-3 py-2">
              <FiPhone className="w-4 h-4 text-seed-green" />
              <input
                type="tel"
                inputMode="tel"
                placeholder="+254 7XX XXX XXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="flex-1 text-sm outline-none bg-transparent"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setChannel("whatsapp")}
                className={`flex-1 py-2 rounded-xl text-xs font-medium border ${channel === "whatsapp" ? "bg-seed-green text-white border-seed-green" : "bg-white text-text-secondary border-light"}`}
              >
                WhatsApp
              </button>
              <button
                onClick={() => setChannel("sms")}
                className={`flex-1 py-2 rounded-xl text-xs font-medium border ${channel === "sms" ? "bg-seed-green text-white border-seed-green" : "bg-white text-text-secondary border-light"}`}
              >
                SMS
              </button>
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <Button
              onClick={handleSendCode}
              disabled={requestOtp.isPending}
              className="w-full h-12 bg-seed-green text-white rounded-xl font-semibold text-sm shadow-md hover:bg-seed-green/90"
            >
              {requestOtp.isPending ? "Sending…" : "Send verification code"}
            </Button>
          </div>
        )}

        {step === "code" && (
          <div className="w-full max-w-xs space-y-3">
            <p className="text-xs text-text-secondary text-center">
              We sent a 6-digit code to {normalizePhone(phone)} via {channel}.
            </p>
            {devCode && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-center">
                SMS not configured — your code is <strong>{devCode}</strong>
              </p>
            )}
            <div className="flex items-center gap-2 border border-light rounded-xl bg-white px-3 py-2">
              <FiShield className="w-4 h-4 text-seed-green" />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\\D/g, ""))}
                className="flex-1 text-sm outline-none bg-transparent tracking-widest text-center"
              />
            </div>
            <input
              type="text"
              placeholder="Your name (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full text-sm border border-light rounded-xl bg-white px-3 py-2 outline-none"
            />
            {error && <p className="text-xs text-red-600">{error}</p>}
            <Button
              onClick={handleVerify}
              disabled={verifyOtp.isPending}
              className="w-full h-12 bg-seed-green text-white rounded-xl font-semibold text-sm shadow-md hover:bg-seed-green/90"
            >
              {verifyOtp.isPending ? "Verifying…" : "Verify & sign in"}
            </Button>
            <button
              onClick={() => { setStep("phone"); setCode(""); setError(null); }}
              className="w-full text-xs text-text-secondary underline"
            >
              Change phone number
            </button>
          </div>
        )}

        <p className="text-[11px] text-text-secondary text-center mt-4 max-w-xs">
          By continuing, you agree to our Terms of Service and Privacy Policy
        </p>
      </div>

      <div className="text-center py-6">
        <p className="text-[11px] text-text-secondary">SeedPro Kenya · Empowering Kenyan Farmers</p>
      </div>
    </div>
  );
}