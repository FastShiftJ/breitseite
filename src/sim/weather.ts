import type { MapConfig, WeatherKey } from '../config/types';
import { DEG, clamp, lerp, lerpAngle } from '../core/math';
import { BALANCE } from '../config/balancing';

/** Wetter und Tageszeit als Funktion der Matchzeit. */
export class Weather {
  fog = 0; rain = 0; cloud = 0; wind = 0; /** Richtung, in die der Wind weht (rad). */ windDir = 0; sea = 0; storm = 0; hour = 12;
  private keys: WeatherKey[];
  constructor(private map: MapConfig, variant: number) {
    this.keys = map.weather[variant % map.weather.length];
    this.update(0);
  }
  update(progress: number) {
    const p = clamp(progress, 0, 1), k = this.keys;
    let i = 0;
    while (i < k.length - 2 && p > k[i + 1].t) i++;
    const a = k[i], b = k[i + 1], t = clamp((p - a.t) / (b.t - a.t), 0, 1);
    this.fog = lerp(a.fog, b.fog, t); this.rain = lerp(a.rain, b.rain, t); this.cloud = lerp(a.cloud, b.cloud, t);
    this.wind = lerp(a.wind, b.wind, t); this.sea = lerp(a.sea, b.sea, t);
    this.storm = lerp(a.storm ?? 0, b.storm ?? 0, t);
    this.windDir = lerpAngle(a.windDir * DEG, b.windDir * DEG, t);
    this.hour = lerp(this.map.hours[0], this.map.hours[1], p);
  }
  /** 0 = Tag, 1 = Nacht. */
  get night() { return clamp((this.hour - 18.2) / 1.2, 0, 1); }
  get visibility() {
    const D = BALANCE.detection;
    return lerp(D.clearVisibility, D.fogVisibility, clamp(this.fog + this.rain * 0.25, 0, 1)) * lerp(1, D.nightFactor, this.night);
  }
  get windX() { return Math.sin(this.windDir) * this.wind; }
  get windZ() { return -Math.cos(this.windDir) * this.wind; }
}
