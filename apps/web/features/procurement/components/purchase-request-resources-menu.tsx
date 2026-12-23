"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function PurchaseRequestResourcesMenu({ projectId }: { projectId: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="min-h-11 gap-2 md:min-h-10">
          Recursos de obra <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link href={`/proyectos/${projectId}/materiales`}>Materiales</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/proyectos/${projectId}/mano-obra`}>Mano de obra</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={`/proyectos/${projectId}/equipos`}>Equipos</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
