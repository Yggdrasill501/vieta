# Template for the tap repo Yggdrasill501/homebrew-vieta (Formula/vieta.rb).
# After each release, set `version` and copy the four sha256 values from the release's SHA256SUMS.
# Users install with: brew install yggdrasill501/vieta/vieta
class Vieta < Formula
  desc "Let AI agents work on your data without seeing who it is about"
  homepage "https://github.com/Yggdrasill501/vieta"
  version "0.1.0"
  license "Apache-2.0"

  base = "https://github.com/Yggdrasill501/vieta/releases/download/v#{version}"

  on_macos do
    on_arm do
      url "#{base}/vieta-#{version}-darwin-arm64.tar.gz"
      sha256 "REPLACE_WITH_DARWIN_ARM64_SHA256"
    end
    on_intel do
      url "#{base}/vieta-#{version}-darwin-x64.tar.gz"
      sha256 "REPLACE_WITH_DARWIN_X64_SHA256"
    end
  end

  on_linux do
    on_arm do
      url "#{base}/vieta-#{version}-linux-arm64.tar.gz"
      sha256 "REPLACE_WITH_LINUX_ARM64_SHA256"
    end
    on_intel do
      url "#{base}/vieta-#{version}-linux-x64.tar.gz"
      sha256 "REPLACE_WITH_LINUX_X64_SHA256"
    end
  end

  def install
    bin.install "vieta"
  end

  test do
    output = pipe_output("#{bin}/vieta anonymize", "mail jana@example.com", 0)
    assert_equal "mail [[EMAIL_1]]", output
  end
end
