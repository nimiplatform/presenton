"use client";

import Link from "next/link";
import Image from "next/image";
import Wrapper from "@/components/Wrapper";

export default function GenerateHeader() {
  return (
    <header className="h-[66px] bg-white">
      <Wrapper className="flex h-full items-center justify-between gap-3 px-4 sm:px-10 lg:px-20">
        <Link href="/dashboard" aria-label="Presenton dashboard" className="rounded-full focus-visible:ring-2 focus-visible:ring-[#7A5AF8]">
          <Image src="/logo-with-bg.png" alt="Presenton" width={40} height={41} />
        </Link>
        <Link href="/settings" className="rounded-lg px-3 py-2 text-sm hover:bg-[#F8F8FA] focus-visible:ring-2 focus-visible:ring-[#7A5AF8]">
          Settings
        </Link>
      </Wrapper>
    </header>
  );
}
