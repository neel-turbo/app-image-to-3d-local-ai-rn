import React from 'react';
// One file per icon, never the package index: the index pulls in all ~1,600 icons,
// and one of them (icons/infinity) declares `const Infinity`, which Hermes refuses to
// compile. Per-icon files also keep the bundle small.
import Aperture from 'lucide-react-native/icons/aperture';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import Bot from 'lucide-react-native/icons/bot';
import Box from 'lucide-react-native/icons/box';
import Camera from 'lucide-react-native/icons/camera';
import Check from 'lucide-react-native/icons/check';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import CircleUser from 'lucide-react-native/icons/circle-user';
import Download from 'lucide-react-native/icons/download';
import Focus from 'lucide-react-native/icons/focus';
import Grid3x3 from 'lucide-react-native/icons/grid-3x3';
import Hammer from 'lucide-react-native/icons/hammer';
import House from 'lucide-react-native/icons/house';
import Image from 'lucide-react-native/icons/image';
import ImagePlus from 'lucide-react-native/icons/image-plus';
import Images from 'lucide-react-native/icons/images';
import Info from 'lucide-react-native/icons/info';
import Layers from 'lucide-react-native/icons/layers';
import Lightbulb from 'lucide-react-native/icons/lightbulb';
import Orbit from 'lucide-react-native/icons/orbit';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Rotate3d from 'lucide-react-native/icons/rotate-3d';
import ScanLine from 'lucide-react-native/icons/scan-line';
import Settings from 'lucide-react-native/icons/settings';
import Share2 from 'lucide-react-native/icons/share-2';
import Sparkles from 'lucide-react-native/icons/sparkles';
import Timer from 'lucide-react-native/icons/timer';
import Trash2 from 'lucide-react-native/icons/trash';
import TriangleAlert from 'lucide-react-native/icons/triangle-alert';
import WandSparkles from 'lucide-react-native/icons/wand-sparkles';
import Wifi from 'lucide-react-native/icons/wifi';
import WifiOff from 'lucide-react-native/icons/wifi-off';
import X from 'lucide-react-native/icons/x';
import Zap from 'lucide-react-native/icons/zap';
import type {LucideIcon} from 'lucide-react-native';
import {useTheme} from '@threed/theme';

/** The app's icon set (Lucide, drawn as SVG so it's sharp at any size). */
export const ICONS = {
  home: House,
  gallery: Images,
  profile: CircleUser,
  camera: Camera,
  shutter: Aperture,
  'image-plus': ImagePlus,
  image: Image,
  grid: Grid3x3,
  auto: Zap,
  timer: Timer,
  sparkles: Sparkles,
  wand: WandSparkles,
  cube: Box,
  orbit: Orbit,
  rotate: Rotate3d,
  layers: Layers,
  scan: ScanLine,
  focus: Focus,
  build: Hammer,
  bot: Bot,
  tip: Lightbulb,
  info: Info,
  warning: TriangleAlert,
  wifi: Wifi,
  'wifi-off': WifiOff,
  close: X,
  check: Check,
  'chevron-down': ChevronDown,
  'arrow-right': ArrowRight,
  refresh: RefreshCw,
  trash: Trash2,
  share: Share2,
  download: Download,
  settings: Settings,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export interface IconProps {
  name: IconName;
  size?: number;
  /** Defaults to the theme's text colour. */
  color?: string;
  strokeWidth?: number;
  testID?: string;
}

export function Icon({name, size = 22, color, strokeWidth = 2, testID}: IconProps) {
  const {colors} = useTheme();
  const Glyph = ICONS[name];
  return <Glyph testID={testID ?? `icon-${name}`} size={size} color={color ?? colors.text} strokeWidth={strokeWidth} />;
}
