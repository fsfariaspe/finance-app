import { ImageResponse } from "next/og";

export const size = {
  width: 180,
  height: 180,
};
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#09090b",
          borderRadius: 36,
        }}
      >
        <div
          style={{
            width: 132,
            height: 88,
            borderRadius: 16,
            background: "#10b981",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            overflow: "hidden",
            paddingBottom: 14,
          }}
        >
          <div style={{ width: "100%", height: 18, marginTop: 16, background: "#064e3b" }} />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 14,
              paddingRight: 14,
            }}
          >
            <div style={{ width: 40, height: 10, borderRadius: 6, background: "#ecfdf5" }} />
            <div style={{ display: "flex", alignItems: "center" }}>
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  background: "rgba(209, 250, 229, 0.75)",
                }}
              />
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 999,
                  marginLeft: -6,
                  background: "rgba(236, 253, 245, 0.95)",
                }}
              />
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
