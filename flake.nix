{
  description = "compio.rs flake";

  inputs.nixpkgs.url = "nixpkgs";

  outputs =
    { nixpkgs, ... }:
    {
      devShells =
        nixpkgs.lib.genAttrs
          [
            "aarch64-darwin"
            "aarch64-linux"
            "x86_64-linux"
          ]
          (
            system:
            let
              pkgs = import nixpkgs { inherit system; };
            in
            with pkgs;
            {
              default = mkShell.override { stdenv = stdenvNoLibs; } {
                packages = [
                  wrangler
                  biome
                  nodejs_24
                  typescript
                  typescript-language-server
                  pnpm
                  typst
                  imagemagick
                ];
              };
            }
          );
    };
}
