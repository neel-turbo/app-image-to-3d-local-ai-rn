export interface SharedConfig {
  singleton: true;
  eager: boolean;
  version: string;
  requiredVersion: string;
}
export declare function getSharedDependencies(options?: {eager?: boolean}): Record<string, SharedConfig>;
export declare const sharedDependencyNames: string[];
export declare const dependencies: Record<string, {version: string}>;
