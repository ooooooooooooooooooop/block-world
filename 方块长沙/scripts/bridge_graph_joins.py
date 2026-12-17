"""Source-declared contacts between different mapped members of one deck.

This produces a tentative graph edge, not a promise of physical access. The
runtime walking router validates complete body support and collision on the
actual loaded surfaces before a route using the edge is accepted.
"""
import math


def declared_deck_graph_joins(declarations, accepted, roads, graph_nodes):
    accepted_ids={a.get('sourceBinding',{}).get('id') for a in accepted}
    output=[];seen=set()
    for declaration in declarations:
        joins=declaration.get('graphJoins',[])
        if not joins:continue
        ident=declaration['id'];host_id=declaration['host'];member_ids=set(declaration['members'])
        if ident not in accepted_ids:raise ValueError('Cannot connect an unaccepted deck binding: '+ident)
        host=roads[host_id]
        if not host.get('walkable'):raise ValueError('Deck owner is not open to walking: '+ident)
        host_nodes={n[0] for n in host['sourceNodes']}
        for join in joins:
            member_id=join.get('member');a=join.get('memberNode');b=join.get('hostNode')
            if member_id not in member_ids or member_id not in roads or not roads[member_id].get('walkable'):
                raise ValueError('Invalid walking member for deck contact: '+ident)
            member_nodes={n[0] for n in roads[member_id]['sourceNodes']}
            if a not in member_nodes or b not in host_nodes or a not in graph_nodes or b not in graph_nodes or a==b:
                raise ValueError('Deck contact is not bound to the stated source nodes: '+ident)
            key=tuple(sorted((a,b)))
            if key in seen:raise ValueError('Duplicate deck contact: '+ident)
            seen.add(key);p,q=graph_nodes[a],graph_nodes[b]
            horizontal=math.hypot(p[1]-q[1],p[3]-q[3]);vertical=p[2]-q[2]
            if horizontal>declaration['maxDistanceMetres'] or abs(vertical-declaration.get('verticalOffsetMetres',0))>.05 or horizontal<1e-6:
                raise ValueError('Deck contact is outside its reconstructed shared section: '+ident)
            output.append([a,b,math.hypot(horizontal,vertical),False,
                           {'network':'road','sourceBinding':ident,'physicalValidation':'required-at-runtime'}])
    return output
