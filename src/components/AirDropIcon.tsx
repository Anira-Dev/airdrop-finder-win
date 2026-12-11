import React from "react";

interface AirDropIconProps {
  size?: number;
  className?: string;
}

export const AirDropIcon: React.FC<AirDropIconProps> = ({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M17.5 47.5C11.2 42.3 8 34.5 9.2 26.2C10.9 14.4 21.1 6 33 6.5C44.8 7 54.3 16.5 54.8 28.3C55.2 36.1 51.8 43.2 46.2 47.6"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <path
      d="M22.5 43.2C18.2 39.5 16 33.9 16.9 28C18.1 19.9 25.1 14 33.3 14.4C41.4 14.8 47.9 21.4 48.2 29.5C48.5 34.9 46.1 39.8 42.1 43.1"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <path
      d="M27.4 39C25 36.8 23.7 33.6 24.2 30.2C24.9 25.5 29 22.1 33.8 22.4C38.5 22.7 42.2 26.6 42.3 31.3C42.4 34.4 41 37.2 38.7 39"
      stroke="currentColor"
      strokeWidth="4.2"
      strokeLinecap="round"
    />
    <circle cx="32.5" cy="33" r="3.6" fill="currentColor" />
    <path
      d="M32.5 39.5L26 53.5H39L32.5 39.5Z"
      fill="currentColor"
      opacity="0.22"
    />
  </svg>
);
