"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { RoleGuard } from "@/components/auth/role-guard";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const ROLES = ["Admin", "CaseManager", "CaseWorker", "IntakeSpecialist", "ReadOnlyViewer"] as const;
type Role = (typeof ROLES)[number];

function roleLabel(role: string) {
  return role.replace(/([A-Z])/g, " $1").trim();
}

function RoleSelect({
  value,
  onChange,
  label,
}: {
  value: Role;
  onChange: (role: Role) => void;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      className="h-8 rounded-md border bg-background px-2 text-sm"
      value={value}
      onChange={(e) => onChange(e.target.value as Role)}
    >
      {ROLES.map((r) => (
        <option key={r} value={r}>{roleLabel(r)}</option>
      ))}
    </select>
  );
}

function UsersAdmin() {
  const users = useAuthedQuery(api.users.list, {});
  const me = useAuthedQuery(api.users.getCurrentUser);
  const updateUser = useMutation(api.users.update);
  const addToMyOrganization = useMutation(api.users.addToMyOrganization);

  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("ReadOnlyViewer");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }

  async function onAdd(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    await run(async () => {
      await addToMyOrganization({ email, role: newRole });
      setMessage(`Added ${email}.`);
      setEmail("");
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Users</h1>
        <p className="text-muted-foreground">Manage who can access your organization&apos;s case data.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add someone who has signed up</CardTitle>
          <CardDescription>
            Ask them to sign in once, then enter the email they used. They join your organization with the role you pick.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onAdd} className="flex flex-wrap items-center gap-2">
            <Input
              type="email"
              required
              placeholder="name@example.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="max-w-xs"
            />
            <RoleSelect value={newRole} onChange={setNewRole} label="Role for new user" />
            <Button type="submit" size="sm">Add and activate</Button>
          </form>
          {message && <p className="mt-2 text-sm text-muted-foreground">{message}</p>}
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Card>
        <CardHeader>
          <CardTitle>People in your organization</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Access</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(users ?? []).map((u) => {
                const isMe = u._id === me?._id;
                return (
                  <TableRow key={u._id}>
                    <TableCell className="font-medium">{u.name}</TableCell>
                    <TableCell>{u.email}</TableCell>
                    <TableCell>
                      {isMe ? (
                        <Badge variant="outline">{roleLabel(u.role)}</Badge>
                      ) : (
                        <RoleSelect
                          value={u.role}
                          label={`Role for ${u.name}`}
                          onChange={(role) => run(() => updateUser({ id: u._id, role }))}
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      {isMe ? (
                        "Active"
                      ) : (
                        <Button
                          size="sm"
                          variant={u.isActive ? "outline" : "default"}
                          onClick={() => run(() => updateUser({ id: u._id, isActive: !u.isActive }))}
                        >
                          {u.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export default function UsersManagementPage() {
  return (
    <RoleGuard allowedRoles={["Admin"]}>
      <UsersAdmin />
    </RoleGuard>
  );
}
