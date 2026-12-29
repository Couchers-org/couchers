import { keyframes, styled } from "@mui/material";

// Use the same number of points for each outline so the frame can interpolate
// between the shapes without stretching or rotating the photograph.
function outline(radius: (angle: number) => number) {
  const points = Array.from({ length: 144 }, (_, index) => {
    const angle = (2 * Math.PI * index) / 144;
    const r = radius(angle);
    return [Math.cos(angle), Math.sin(angle)].map((n) => (50 + r * n).toFixed(2) + "%").join(" ");
  });
  return `polygon(${points.join(",")})`;
}

const cookie = outline((a) => 47 + 2.9 * Math.cos(12 * a));
const bloom = outline((a) => 46 + 3.9 * Math.cos(8 * a));
const cushion = outline((a) => 49 / Math.pow(Math.cos(a) ** 4 + Math.sin(a) ** 4, 0.25));
const changeShape = keyframes`
  0%, 20%, 94%, 100% {clip-path:${cookie}}
  30%, 52% {clip-path:${cushion}}
  62%, 84% {clip-path:${bloom}}
`;

export const Portrait = styled("div")({
  width: 148,
  maxWidth: "100%",
  margin: "0 auto",
  "& .MuiAvatar-root": {
    borderRadius: 0,
    clipPath: cookie,
    "@media (prefers-reduced-motion: no-preference)": {
      animation: `${changeShape} 20s ease-in-out infinite`,
    },
  },
});
