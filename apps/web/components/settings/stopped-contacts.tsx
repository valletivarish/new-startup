"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { listContacts, type Contact } from "@/components/contacts/api";
import { formatPhone } from "@/lib/format";

/** People in Contacts who asked us to stop are never called either, so Do not call lists them too. A role that cannot read Contacts sees none. */
export function useStoppedContacts(search: string): Contact[] {
  const stopped = useQuery({
    queryKey: ["contacts", "asked-to-stop"],
    queryFn: () => listContacts({ consent: "withdrawn" }),
    retry: false,
  });
  return search ? [] : (stopped.data?.items ?? []);
}

export function StoppedContacts({ people }: { people: Contact[] }) {
  if (people.length === 0) return null;
  return (
    <div className="mt-6">
      <h3 className="m-0 text-title font-semibold text-text">
        Asked us to stop, in Contacts
      </h3>
      <ul className="m-0 mt-2 grid list-none gap-1 p-0">
        {people.map((c) => (
          <li key={c.id}>
            <Link
              href={`/contacts/${c.id}`}
              className="underline underline-offset-4"
            >
              {c.name}
            </Link>{" "}
            <span className="tabular-nums text-text-2">
              {formatPhone(c.phone)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
