import { useState, useEffect } from 'react'
import { Sun, Moon, Monitor } from 'lucide-react'
import { applyTheme, readStoredTheme, storeTheme, type Theme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const themes: { value: Theme; label: string; icon: typeof Sun; description: string }[] = [
    {
        value: 'light',
        label: 'Clair',
        icon: Sun,
        description: 'Interface lumineuse pour une utilisation de jour.',
    },
    {
        value: 'dark',
        label: 'Sombre',
        icon: Moon,
        description: 'Interface sombre, idéale pour le soir ou les faibles luminosités.',
    },
    {
        value: 'system',
        label: 'Système',
        icon: Monitor,
        description: 'S\'adapte automatiquement aux préférences de votre appareil.',
    },
]

export function SettingsThemePage() {
    const [currentTheme, setCurrentTheme] = useState<Theme>(readStoredTheme)

    // Le suivi du thème système est global (initTheme, main.tsx) : ici, on applique et mémorise le choix.
    useEffect(() => {
        storeTheme(currentTheme)
        applyTheme(currentTheme)
    }, [currentTheme])

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Thème</h2>
                <p className="text-sm text-muted-foreground">
                    Choisissez l'apparence de l'application.
                </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                {themes.map(({ value, label, icon: Icon, description }) => (
                    <button
                        key={value}
                        onClick={() => setCurrentTheme(value)}
                        className={cn(
                            'group relative flex flex-col items-center gap-3 rounded-xl border-2 p-6 text-center transition-all duration-200',
                            currentTheme === value
                                ? 'border-primary bg-primary/5 shadow-md shadow-primary/10'
                                : 'border-transparent bg-muted/50 hover:border-border hover:bg-muted'
                        )}
                    >
                        {/* Active indicator */}
                        {currentTheme === value && (
                            <div className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-primary shadow-lg shadow-primary/30" />
                        )}
                        <div
                            className={cn(
                                'flex h-12 w-12 items-center justify-center rounded-xl transition-colors',
                                currentTheme === value
                                    ? 'bg-primary text-primary-foreground'
                                    : 'bg-background text-muted-foreground group-hover:text-foreground'
                            )}
                        >
                            <Icon className="h-6 w-6" />
                        </div>
                        <div>
                            <p className="font-medium">{label}</p>
                            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
                        </div>
                    </button>
                ))}
            </div>
        </div>
    )
}
